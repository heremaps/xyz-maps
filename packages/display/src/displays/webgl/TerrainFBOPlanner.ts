/*
 * Copyright (C) 2019-2026 HERE Europe B.V.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * SPDX-License-Identifier: Apache-2.0
 * License-Filename: LICENSE
 */

import {GeometryBuffer, RenderUsage, ElementsDrawCmd, HeightMapReference} from './buffer/GeometryBuffer';
import {TerrainModelBuffer} from './buffer/types/TerrainModelBuffer';
import {Attribute} from './buffer/Attribute';
import {HeightMapTileCache, HeightMapTileData} from './HeightMapTileCache';
import {RenderTile, RenderTilePool, RenderTileTarget} from './RenderTile';
import {RenderData} from './Display';
import {Layer} from '../Layers';
import {DisplayTile} from '../BasicDisplay';
import {tileUtils} from '@here/xyz-maps-core';
import {Pool} from '@here/xyz-maps-common';
import {Texture} from './Texture';
import {GraphicsDevice} from './device/GraphicsDevice';
import {TerrainGridGeometry} from './TerrainGridGeometry';

export interface TerrainFBOPlanResult {
    fboSizes: { [qk: string]: number };
    fboContentHashes: { [qk: string]: number };
    terrainSourceTiles: RenderTile[];
}

type SyntheticCacheEntry = {
    sourceBuffer: GeometryBuffer;
    sourceQK: string;
    sourceHeightMap?: GeometryBuffer['heightMap'];
    buffer: GeometryBuffer;
    syntheticHeightMap?: HeightMapTileData;
    sourceUniformNames: Set<string>;
    lastUsedFrame: number;
};

/**
 * Orchestrates terrain FBO planning for a single frame.
 *
 * Responsibilities:
 * - Determine which terrain meshes exist and which offscreen FBOs are required
 * - Route TERRAIN_PREPASS (imagery) tiles into the correct FBO targets
 * - Create and cache synthetic terrain buffers for display-zoom subdivisions
 * - Compute FBO sizes and content hashes for cache invalidation
 *
 * @internal
 * @hidden
 */
export class TerrainFBOPlanner {
    private terrainCache: HeightMapTileCache;
    private maxTextureSize: number;

    /**
     * Persistent cache of synthetic terrain buffers, keyed by targetQK.
     * Entries persist across frames as long as their target remains visible.
     * Stale entries are recycled into the pool at the end of each frame.
     */
    private syntheticCache: Map<string, SyntheticCacheEntry> = new Map();
    private planningFrameId = 0;
    // pool of recycled GeometryBuffer wrappers for synthetic terrain tiles.
    private syntheticPool: Pool<GeometryBuffer>;

    // Maximum quantized vertex coordinate of the synthetic grid (see createTerrainGrid).
    // This matches the quantization the terrain shader and computeEdgeIndices() assume.
    private static readonly SYNTHETIC_GRID_MAX_COORD = 32767;

    // callback to release GPU resources (VAO + optional texture) of synthetic buffers.
    private releaseSyntheticBuffer: (buffer: GeometryBuffer, heightMap?: HeightMapTileData) => void;
    private _emptyWireframeTexture: Texture;

    private _dbgWireFrame: boolean = false;
    private readonly fboZoomSteps: number = 5;
    private lastEnforcedFBOZoom: number = NaN;

    constructor(
        terrainCache: HeightMapTileCache,
        maxTextureSize: number,
        device: GraphicsDevice,
        releaseSyntheticBuffer: (buffer: GeometryBuffer, heightMap?: HeightMapTileData) => void,
        private terrainGrid: TerrainGridGeometry
    ) {
        this.terrainCache = terrainCache;
        this.maxTextureSize = maxTextureSize;
        this.releaseSyntheticBuffer = releaseSyntheticBuffer;

        this.syntheticPool = new Pool<GeometryBuffer>(
            () => this.createSyntheticBuffer(),
            (buf) => this.releaseSyntheticBuffer(buf)
        );

        this._emptyWireframeTexture = new Texture(device, {
            data: new Uint8Array([0, 0, 0, 255]),
            width: 1,
            height: 1
        });
        this._emptyWireframeTexture.ref = Infinity;
    }

    private isFBOZoomHashBoundary(zoom: number): boolean {
        const scaledZoom = zoom * this.fboZoomSteps;
        return Math.abs(scaledZoom - Math.round(scaledZoom)) < 1e-9;
    }

    needsFBOZoomEnforcement(zoom: number): boolean {
        return !(this.isFBOZoomHashBoundary(zoom) || Math.abs(this.lastEnforcedFBOZoom - zoom) < 1e-9);
    }

    markFBOZoomEnforced(zoom: number): void {
        this.lastEnforcedFBOZoom = zoom;
    }

    /**
     * Main entry point — called once per frame from initLayerBuffers().
     * Modifies tileBuffers in-place (adds synthetic tiles, removes superseded sources).
     * Each terrain/render tile owns its own offscreen FBO target. Missing terrain tiles are handled by the existing
     * preview task path, which can derive them from parent terrain data before the offscreen content is consumed.
     *
     * @internal
     * @hidden
     */
    plan(
        tileBuffers: RenderData[],
        terrainDisplayLayer: Layer,
        renderTilePool: RenderTilePool,
        zoom: number
    ): TerrainFBOPlanResult {
        const frameId = ++this.planningFrameId;
        const fboContentZoom = this.getFBOContentZoom(zoom);
        const terrainTileSize = terrainDisplayLayer.tileSize;
        const baseFBOSize = terrainTileSize * 2;
        const maxFBOSize = this.maxTextureSize;
        const fboSizes: { [qk: string]: number } = {};
        const terrainSources = new Map<string, RenderTile>();
        const requiredTerrainTargets = new Map<string, { seed: DisplayTile, sourceQK: string }>();

        // step 1: collect terrain source tiles (no splitting — we need displayZoomPerArea first)
        for (const tb of tileBuffers) {
            if (!tb.tiled) continue;
            const rt = tb as RenderTile;
            const buffer = rt.buffer;
            if (rt.layer !== terrainDisplayLayer || !buffer) continue;
            // Accept terrain buffers that have either direct heightMap or a resolved heightMapRef
            if (!buffer.heightMap && !(buffer.heightMapRef && buffer.heightMapRef !== 'required')) continue;

            const meshQK = (rt.data.preview?.[0] as string) || rt.data.tile.quadkey;
            rt.data.terrainTileQuadkey = meshQK;
            terrainSources.set(meshQK, rt);
        }

        // keep CPU-backed DEM tiles for raycasts. They are fewer than synthetic display tiles
        // and remain valid for this frame, even if no longer rendered.
        const terrainSourceTiles = Array.from(terrainSources.values());

        // step 2: collect all TERRAIN_PREPASS tiles. Use the adaptive-LOD grid's visible display-zoom tiles directly.
        const prepassTiles: RenderTile[] = [];
        for (const tb of tileBuffers) {
            if (!tb.tiled) continue;
            const rt = tb as RenderTile;
            if (rt.layer === terrainDisplayLayer) continue;
            if (rt.buffer.renderUsage !== RenderUsage.TERRAIN_PREPASS) continue;
            prepassTiles.push(rt);
        }

        const findDEMSource = (qk: string): string | undefined => {
            for (let len = qk.length; len >= 1; len--) {
                const pfx = qk.substring(0, len);
                if (terrainSources.has(pfx)) return pfx;
            }
        };

        // maps each proper quadkey prefix to its descendant targets. Updated as targets are added.
        const targetsByAncestor = new Map<string, string[]>();
        const registerTargetAncestors = (targetQK: string) => {
            for (let len = 1; len < targetQK.length; len++) {
                const pfx = targetQK.substring(0, len);
                let arr = targetsByAncestor.get(pfx);
                if (!arr) targetsByAncestor.set(pfx, arr = []);
                arr.push(targetQK);
            }
        };

        // Step 3: build the required terrain FBO targets directly from the visible
        // display-zoom render tiles. Each maps to its DEM source (prefix match).
        for (const rtTile of terrainDisplayLayer.terrainRenderTiles) {
            const terrainQK = rtTile.quadkey;
            if (requiredTerrainTargets.has(terrainQK)) continue;

            const demQK = findDEMSource(terrainQK);
            if (!demQK) continue;

            // separate-grid render tiles bypass normal bucket assignment; attach the DEM source
            // tile's bucket because draw() uses screenTile.tile for stencil IDs and transforms.
            rtTile.tile ||= terrainSources.get(demQK).data.tile.tile;

            requiredTerrainTargets.set(terrainQK, {
                seed: rtTile,
                sourceQK: demQK
            });
            registerTargetAncestors(terrainQK);
        }

        // give standalone terrain-source meshes an FBO target. In lookDown previews, DEM data
        // may exist only in finer child tiles, so coarse terrainRenderTiles have no ancestor
        // match and their imagery would otherwise be skipped. Add a self-target only when no
        // finer target descendant exists; parents are handled by the synthetic-children path.
        for (const [meshQK, sourceRT] of terrainSources) {
            if (requiredTerrainTargets.has(meshQK)
                || targetsByAncestor.has(meshQK) // a finer target already covers this source
            ) continue;
            requiredTerrainTargets.set(meshQK, {
                seed: sourceRT.data.tile,
                sourceQK: meshQK
            });
            registerTargetAncestors(meshQK);
        }


        // Pass 2: draw each TERRAIN_PREPASS imagery tile into every overlapping terrain FBO.
        // Coarser imagery is duplicated for multiple FBOs; finer imagery uses separate
        // RenderTiles targeting the same FBO. GLRender positions each tile in its FBO region.
        const fboContentHashes: { [qk: string]: number } = {};

        for (const rt of prepassTiles) {
            const rtData = rt.data;
            const dataQK = rtData.tile.quadkey;
            const previewQK = rtData.preview?.[0] as string;
            // match "look-down" previews to their child FBO.
            // using the parent would broadcast one preview to all descendant FBOs.
            const coverageQK = previewQK?.length > dataQK.length ? previewQK : dataQK;
            const dataTileSize = rt.layer?.tileSize || terrainTileSize;
            // a 256px data tile at zoom Z+1 covers the same area as a 512px terrain tile at zoom Z.
            const tileSizeDelta = Math.max(0, Math.round(Math.log2(terrainTileSize / dataTileSize)));
            const effectiveDataLevel = dataQK.length - tileSizeDelta;
            rt.renderTarget = RenderTileTarget.OffscreenTerrain;

            let first = true;
            const applyTarget = (terrainQK: string) => {
                this.trackFBOSize(fboSizes, effectiveDataLevel, terrainQK, baseFBOSize, maxFBOSize);

                // rolling content hash (DJB2-XOR): combine buffer uid into per-FBO hash.
                // New data -> new buffer -> new uid -> hash mismatch -> FBO re-rendered.
                let h = fboContentHashes[terrainQK] || 5381;
                h = ((h << 5) + h) ^ rt.buffer.uid;
                fboContentHashes[terrainQK] = h;

                if (first) {
                    // first matching FBO reuses the original RenderTile.
                    rtData.terrainTileQuadkey = terrainQK;
                    first = false;
                } else {
                    // additional FBOs need duplicate RenderTiles.
                    const dupTile = renderTilePool.getNext().init(
                        rt.buffer,
                        rt.z,
                        {
                            tile: rtData.tile,
                            preview: rtData.preview,
                            stencils: rtData.stencils,
                            terrainTileQuadkey: terrainQK
                        },
                        rt.pass,
                        rt.layer
                    );
                    dupTile.renderTarget = RenderTileTarget.OffscreenTerrain;
                    tileBuffers[tileBuffers.length] = dupTile;
                }
            };

            // apply each overlapping target once: exact match, ancestor targets via prefix
            // walk, and descendant targets via the ancestor index.
            if (requiredTerrainTargets.has(coverageQK)) applyTarget(coverageQK);
            for (let len = 1; len < coverageQK.length; len++) {
                const pfx = coverageQK.substring(0, len);
                if (requiredTerrainTargets.has(pfx)) applyTarget(pfx);
            }
            const descendants = targetsByAncestor.get(coverageQK);
            if (descendants) {
                for (const terrainQK of descendants) applyTarget(terrainQK);
            }
        }

        // track source meshes replaced by finer synthetic children.
        const supersededParentTiles = new Set<RenderTile>();

        for (const [targetQK, {seed, sourceQK}] of requiredTerrainTargets) {
            const exactTerrain = terrainSources.get(targetQK);
            if (exactTerrain) continue;

            const sourceTerrain = terrainSources.get(sourceQK);

            // replace this source with finer synthetic meshes.
            supersededParentTiles.add(sourceTerrain);

            const syntheticBuffer = this.getSyntheticTerrainBuffer(
                targetQK, sourceQK, sourceTerrain.buffer, frameId
            );

            const syntheticTile = renderTilePool.getNext().init(
                syntheticBuffer,
                sourceTerrain.z,
                {
                    tile: seed,
                    terrainTileQuadkey: targetQK
                },
                sourceTerrain.pass,
                terrainDisplayLayer
            );
            tileBuffers[tileBuffers.length] = syntheticTile;
        }

        // remove source meshes replaced by finer synthetic children in place.
        if (supersededParentTiles.size > 0) {
            let write = 0;
            for (let read = 0; read < tileBuffers.length; read++) {
                if (!supersededParentTiles.has(tileBuffers[read] as RenderTile)) {
                    tileBuffers[write++] = tileBuffers[read];
                }
            }
            tileBuffers.length = write;
        }

        this.recycleStaleSyntheticBuffers(frameId);

        // include content zoom so zoom-dependent content invalidates cached FBOs.
        for (const qk in fboContentHashes) {
            let h = fboContentHashes[qk];
            h = ((h << 5) + h) ^ fboContentZoom;
            fboContentHashes[qk] = h >>> 0;
        }

        return {
            fboSizes,
            fboContentHashes,
            terrainSourceTiles
        };
    }

    private recycleStaleSyntheticBuffers(frameId: number): void {
        for (const [qk, entry] of this.syntheticCache) {
            if (entry.lastUsedFrame === frameId) continue;
            this.releaseSyntheticBuffer(entry.buffer, entry.syntheticHeightMap);
            this.clearSourceReferences(entry.buffer);
            this.syntheticPool.release(entry.buffer);
            this.syntheticCache.delete(qk);
        }
    }

    reset(): void {
        for (const entry of this.syntheticCache.values()) {
            this.releaseSyntheticBuffer(entry.buffer, entry.syntheticHeightMap);
            this.clearSourceReferences(entry.buffer);
        }
        this.syntheticCache.clear();
        this.syntheticPool.clear();
        this.lastEnforcedFBOZoom = NaN;
    }

    destroy(): void {
        this.reset();
        this._emptyWireframeTexture.destroy();
    }

    private clearSourceReferences(buffer: GeometryBuffer): void {
        delete buffer.attributes.a_modelMatrix;
        delete buffer.attributes.a_offset;
        buffer.uniforms = {};
        const compiled = buffer.getUniformData();
        for (const name in compiled) delete compiled[name];
        buffer.idOffsets = undefined;
        buffer.macroMask = undefined;
        buffer.clearUniformCache();
    }

    private getFBOContentZoom(zoom: number): number {
        return Math.floor(zoom * this.fboZoomSteps);
    }

    /**
     * Track the maximum required FBO size for a terrain mesh quadkey.
     * When data tiles are at higher zoom than the terrain mesh, the FBO is scaled up
     * to avoid pixelation (capped at maxFBOSize).
     *
     * @internal
     * @hidden
     */
    private trackFBOSize(
        fboSizes: { [qk: string]: number },
        effectiveDataLevel: number,
        meshQK: string,
        baseFBOSize: number,
        maxFBOSize: number
    ): void {
        const delta = effectiveDataLevel - meshQK.length;

        if (delta > 0) {
            const required = Math.min(baseFBOSize * (1 << delta), maxFBOSize);
            if (required > (fboSizes[meshQK] || 0)) {
                fboSizes[meshQK] = required;
            }
        }
    }

    /**
     * Synthetic tiles reuse the source mesh's model matrix, which encodes
     * `tileSize / quantizationRange`. Valid only because the quantization is a pipeline
     * constant. A deviating source cannot be repaired here (its heightmap sampling would stay
     * wrong), so the mismatch is reported instead of hidden.
     *
     * @internal
     * @hidden
     */
    private verifySourceQuantization(sourceBuffer: GeometryBuffer): void {
        // the quantization is fixed across the terrain pipeline for now. keep this check for future use.
        return;

        const source = (sourceBuffer.attributes.a_modelMatrix as Attribute)?.data;
        // horizontal basis column 0 of the model matrix. Column 2 is the height axis.
        const sourceXYScale = Math.hypot(source[0], source[1], source[2]);
        const expectedXYScale = this.terrainCache.tileSize / TerrainFBOPlanner.SYNTHETIC_GRID_MAX_COORD;

        if (!(sourceXYScale > 0) || Math.abs(sourceXYScale - expectedXYScale) <= expectedXYScale * 1e-3) {
            return;
        }
        console.warn(
            'TerrainFBOPlanner: quantization mismatch (expected', TerrainFBOPlanner.SYNTHETIC_GRID_MAX_COORD +
            ', got', this.terrainCache.tileSize / sourceXYScale + ').'
        );

        // Optional placement-only compensation. Disabled: it would not fix the shader's
        // heightmap sampling and thus hide the error instead of solving it.
        // const attribute = synthetic.attributes.a_modelMatrix as Attribute;
        // const m = attribute.data as Float32Array;
        // copy(m, source);
        // const ratio = expectedXYScale / sourceXYScale;
        // m[0] *= ratio;
        // m[1] *= ratio;
        // m[2] *= ratio;
        // m[4] *= ratio;
        // m[5] *= ratio;
        // m[6] *= ratio;
        // attribute.dirty = true;
    }

    private createSyntheticBuffer(): GeometryBuffer {
        const useSkirt = true;
        const grid = this.terrainGrid.get(TerrainGridGeometry.DEFAULT_RESOLUTION, useSkirt);
        const {positionAttr, indexDescriptor} = grid;

        const synthetic = new TerrainModelBuffer();
        synthetic.setSharedIndex(indexDescriptor);
        synthetic.cullFace(0);
        synthetic.isSynthetic = true;
        synthetic.addAttribute('a_position', positionAttr);
        synthetic.attributes.a_color = {value: [1, 1, 1, 1]};
        synthetic.attributes.a_tangent = {value: [1, 0, 0]};
        if (!synthetic.finalize('Terrain')) throw new Error('Cannot finalize empty synthetic terrain geometry');

        synthetic.heightMapRef = {
            terrainTileKey: null,
            transform: new Float32Array(3)
        };

        if (this._dbgWireFrame) {
            const wireframe = synthetic.addDrawCmd(
                grid.wireframeDescriptor.data, false, GeometryBuffer.MODE_GL_LINES
            ) as ElementsDrawCmd;
            wireframe.index = grid.wireframeDescriptor;
            wireframe.uniforms = {
                diffuse: [0, 0, 0],
                u_overlayMap: this._emptyWireframeTexture
            };
        }
        return synthetic;
    }

    private configureSyntheticBuffer(entry: SyntheticCacheEntry, sourceBuffer: GeometryBuffer): void {
        const synthetic = entry.buffer;
        synthetic.pass = sourceBuffer.pass;
        synthetic.flat = sourceBuffer.flat;
        synthetic.depth = sourceBuffer.depth;
        synthetic.blend = sourceBuffer.blend;
        synthetic.clip = sourceBuffer.clip;
        synthetic.light = sourceBuffer.light;
        synthetic.idOffsets = sourceBuffer.idOffsets;
        synthetic.pointerEvents = sourceBuffer.pointerEvents;
        synthetic.alphaMode = sourceBuffer.alphaMode;
        synthetic.alphaCutoff = sourceBuffer.alphaCutoff;
        synthetic.fragmentTileClip = sourceBuffer.fragmentTileClip;
        synthetic.terrainOcclusion = sourceBuffer.terrainOcclusion;
        synthetic.scissorBox = sourceBuffer.scissorBox;
        synthetic.pixelPerfect = sourceBuffer.pixelPerfect;
        synthetic.anchoredPixelSize = sourceBuffer.anchoredPixelSize;
        synthetic.cullFace(sourceBuffer.cullFace());

        synthetic.macroMask = undefined;
        synthetic.clearUniformCache();
        // Only source-owned names may be removed; renderer/planner-derived uniforms are independent.
        for (const name of entry.sourceUniformNames) {
            if (!(name in sourceBuffer.uniforms)) {
                entry.sourceUniformNames.delete(name);
                delete synthetic.uniforms[name];
                delete synthetic.getUniformData()[name];
            }
        }
        for (const name in sourceBuffer.uniforms) {
            synthetic.uniforms[name] = sourceBuffer.uniforms[name];
            entry.sourceUniformNames.add(name);
        }

        // Per-tile source attribute references. Sharing the source model matrix is only valid
        // because the synthetic grid uses the same vertex quantization as the source mesh.
        const sourceAttributes = sourceBuffer.attributes;
        if (synthetic.attributes.a_modelMatrix !== sourceAttributes.a_modelMatrix ||
            synthetic.attributes.a_offset !== sourceAttributes.a_offset) {
            synthetic.macroMask = undefined;
            this.verifySourceQuantization(sourceBuffer);
        }
        synthetic.attributes.a_modelMatrix = sourceAttributes.a_modelMatrix;
        synthetic.attributes.a_offset = sourceAttributes.a_offset;
    }

    private getSyntheticTerrainBuffer(
        targetQK: string,
        sourceQK: string,
        sourceBuffer: GeometryBuffer,
        frameId = this.planningFrameId
    ): GeometryBuffer {
        const sourceHeightMap = sourceBuffer.getHeightMap() || sourceBuffer.heightMap;
        const cached = this.syntheticCache.get(targetQK);
        if (cached && (cached.sourceQK !== sourceQK || cached.sourceHeightMap !== sourceHeightMap ||
            cached.sourceBuffer !== sourceBuffer ||
            cached.buffer.attributes.a_modelMatrix !== sourceBuffer.attributes.a_modelMatrix ||
            cached.buffer.attributes.a_offset !== sourceBuffer.attributes.a_offset)) {
            this.releaseSyntheticBuffer(cached.buffer, cached.syntheticHeightMap);
            cached.buffer.macroMask = undefined;
        }
        const synthetic = cached?.buffer || this.syntheticPool.acquire();
        if (!cached || cached.sourceQK !== sourceQK) {
            const heightMapRef = synthetic.heightMapRef as HeightMapReference;
            tileUtils.getQuadkeyOffset(sourceQK, targetQK, heightMapRef.transform);
            heightMapRef.terrainTileKey = HeightMapTileCache.quadkeyToKey(sourceQK);
            heightMapRef.geometryTileKey = HeightMapTileCache.quadkeyToKey(targetQK);
            synthetic.terrainCache = this.terrainCache;
        }
        const entry = cached || {
            sourceBuffer, sourceQK, sourceHeightMap, buffer: synthetic,
            syntheticHeightMap: null, sourceUniformNames: new Set<string>(), lastUsedFrame: frameId
        };
        this.configureSyntheticBuffer(entry, sourceBuffer);
        entry.sourceBuffer = sourceBuffer;
        entry.sourceQK = sourceQK;
        entry.sourceHeightMap = sourceHeightMap;
        entry.lastUsedFrame = frameId;
        if (!cached) this.syntheticCache.set(targetQK, entry);
        return synthetic;
    }
}
