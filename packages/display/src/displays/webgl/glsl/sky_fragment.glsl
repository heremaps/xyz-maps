#version 300 es
precision lowp float;

uniform vec2 u_horizon;
uniform sampler2D u_fill;
uniform mediump vec4 u_skyFog;

in mediump vec2 v_texcoord;
out vec4 fragColor;

#include "utils.glsl/fog"

#ifdef USE_FOG
uniform vec4 u_groundColor;
// x: Camera height above sea level in display pixels.
// y: Downward component of the center ray (cos(pitch)).
// z: Change in the downward component per unit of screen Y in NDC (subtracted).
uniform highp vec3 u_groundProjection;
#endif

void main() {
    #ifdef USE_FOG
    highp float ndcY = 1.0 - 2.0 * v_texcoord.y;
    if (2.0 * v_texcoord.y >= u_horizon.x) {
        highp float rayDown = u_groundProjection.y - ndcY * u_groundProjection.z;
        highp float depth = rayDown > 0.0 ? u_groundProjection.x / rayDown : u_fogRange.y;
        // The clear color is stored as supplied; preserve its alpha and RGB convention.
        fragColor = vec4(applyFogAtDepth(u_groundColor.rgb, 1.0, depth), u_groundColor.a);
        return;
    }
    float skyProgress = (u_horizon.x - 2.0 * v_texcoord.y) / u_horizon.y;
    #else
    float horizonScale = u_horizon.x / u_horizon.y;
    float skyProgress = (1.0 - v_texcoord.y) * horizonScale;
    #endif
    fragColor = texture(u_fill, vec2(skyProgress, 0.0));
    if (u_skyFog.a > 0.0) {
        mediump float blend = smoothstep(0.0, u_skyFog.a, skyProgress);
        fragColor = mix(vec4(u_skyFog.rgb, 1.0), fragColor, blend);
    }
}
