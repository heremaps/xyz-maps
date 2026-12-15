precision lowp float;

varying vec4 v_fill;

#include "utils.glsl/fog"

void main(void){
    #ifdef USE_FOG
    gl_FragColor = vec4(applyFog(v_fill.rgb, v_fill.a), v_fill.a);
    #else
    gl_FragColor = v_fill;
    #endif
}
