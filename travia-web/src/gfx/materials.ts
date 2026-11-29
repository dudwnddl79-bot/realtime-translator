import * as THREE from 'three';
import { grassTex, dirtTex, cobbleTex, flagTex } from './textures';

/**
 * 모든 셰이더가 공유하는 전역 값.
 * uPlayerPx: 플레이어 화면 위치(드로잉버퍼 픽셀), uPlayerDepth: 카메라로부터 플레이어 깊이,
 * uFadeR: 투명 처리 반경(픽셀). 플레이어를 가리는 나무를 성기게 만드는 데 쓴다.
 */
export const GLOBAL = {
  uTime: { value: 0 },
  uPlayerPx: { value: new THREE.Vector2(-9999, -9999) },
  uPlayerDepth: { value: 0 },
  uFadeR: { value: 120 },
};

const NOISE_GLSL = /* glsl */ `
  float h21(vec2 p){ p = fract(p*vec2(123.34,456.21)); p += dot(p,p+45.32); return fract(p.x*p.y); }
  float vnoise(vec2 p){
    vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);
    return mix(mix(h21(i),h21(i+vec2(1,0)),f.x), mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x), f.y);
  }
  float fbm(vec2 p){ float a=0.5, s=0.0; for(int i=0;i<4;i++){ s+=a*vnoise(p); p*=2.03; a*=0.5; } return s; }
`;

/**
 * 바람 흔들림: 높이(base 위)의 제곱에 비례해 흔들린다. 나무/풀/깃발용.
 * 인스턴스마다 위치가 달라 위상이 어긋나므로 자연스럽게 일렁인다.
 */
export function applyWind(m: THREE.Material, strength: number, base: number, speed = 1.6, fade = false): THREE.Material {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = GLOBAL.uTime;
    if (fade) {
      // 플레이어보다 카메라 쪽에 있고 화면상 플레이어 주변이면 바둑판 무늬로 구멍을 내 속이 비쳐 보이게
      sh.uniforms.uPlayerPx = GLOBAL.uPlayerPx;
      sh.uniforms.uPlayerDepth = GLOBAL.uPlayerDepth;
      sh.uniforms.uFadeR = GLOBAL.uFadeR;
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\nuniform vec2 uPlayerPx;\nuniform float uPlayerDepth;\nuniform float uFadeR;`)
        .replace(
          '#include <clipping_planes_fragment>',
          /* glsl */ `#include <clipping_planes_fragment>
          float fd = length(gl_FragCoord.xy - uPlayerPx);
          if (fd < uFadeR && vViewPosition.z < uPlayerDepth - 0.6) {
            float k = 0.6 * (1.0 - smoothstep(uFadeR * 0.55, uFadeR, fd));
            vec2 cell = mod(floor(gl_FragCoord.xy), 2.0);
            float pattern = cell.x == cell.y ? 0.25 : 0.75;
            if (k > pattern) discard;
          }`,
        );
    }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nuniform float uTime;`)
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec2 wp = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
        #else
          vec2 wp = vec2(modelMatrix[3][0], modelMatrix[3][2]);
        #endif
        float sw = sin(uTime*${speed.toFixed(2)} + wp.x*0.35 + wp.y*0.27) * 0.6 + sin(uTime*${(speed * 2.3).toFixed(2)} + wp.x*0.9) * 0.25;
        float hh = max(0.0, position.y - ${base.toFixed(2)});
        transformed.x += sw * ${strength.toFixed(3)} * hh * hh;
        transformed.z += sw * ${(strength * 0.6).toFixed(3)} * hh * hh;`,
      );
  };
  m.customProgramCacheKey = () => `wind${strength}_${base}_${speed}_${fade ? 1 : 0}`;
  return m;
}

/**
 * 외곽광(rim light): 시선과 수직인 테두리를 밝혀 캐릭터가 배경에서 도드라지게 한다.
 * 몬스터에 마우스를 올리면 이 색을 붉게 바꿔 강조한다.
 */
export function applyRim(m: THREE.MeshStandardMaterial, color: THREE.Color, power = 2.6): void {
  m.userData.rim = color;
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = { value: color };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nuniform vec3 uRim;`)
      .replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        vec3 rimV = isOrthographic ? vec3(0.0,0.0,1.0) : normalize(vViewPosition);
        float rimF = 1.0 - clamp(dot(normal, rimV), 0.0, 1.0);
        totalEmissiveRadiance += uRim * pow(rimF, ${power.toFixed(1)});`,
      );
  };
  m.customProgramCacheKey = () => `rim${power}`;
}

/**
 * 지형 스플랫 재질: 꼭짓점마다 4종(잔디/흙/돌길/던전바닥) 가중치를 받아
 * 월드 좌표로 타일링한 텍스처를 섞는다. 노이즈로 경계를 울퉁불퉁하게 만들고,
 * 초원에서는 천천히 흘러가는 구름 그림자를 얹는다.
 */
export function makeGroundMaterial(clouds: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const tex = [grassTex(), dirtTex(), cobbleTex(), flagTex()];
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = GLOBAL.uTime;
    tex.forEach((t, i) => (sh.uniforms[`uT${i}`] = { value: t }));
    sh.uniforms.uClouds = { value: clouds ? 1 : 0 };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aSplat;\nvarying vec4 vSplat;\nvarying vec2 vWXZ;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvSplat = aSplat;\nvWXZ = position.xz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nuniform sampler2D uT0, uT1, uT2, uT3;\nuniform float uTime, uClouds;\nvarying vec4 vSplat;\nvarying vec2 vWXZ;\n${NOISE_GLSL}`,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        vec2 tuv = vWXZ / 3.2;
        float n = fbm(vWXZ * 0.55);
        vec4 w = vSplat;
        // 경계를 노이즈로 흐트러뜨린 뒤 날카롭게 → 자연스러운 흙길/돌길 가장자리
        w = max(w + (n - 0.5) * 0.55 * (1.0 - w), 0.0);
        w = pow(w, vec4(3.0));
        w /= max(1e-4, w.x + w.y + w.z + w.w);
        vec3 c = texture2D(uT0, tuv).rgb * w.x + texture2D(uT1, tuv).rgb * w.y
               + texture2D(uT2, tuv * 1.25).rgb * w.z + texture2D(uT3, tuv * 0.8).rgb * w.w;
        // 큰 규모의 밝기 얼룩 (반복 무늬 감추기)
        c *= 0.86 + fbm(vWXZ * 0.08) * 0.28;
        if (uClouds > 0.5) {
          float cl = smoothstep(0.45, 0.75, fbm(vWXZ * 0.035 + vec2(uTime * 0.012, uTime * 0.007)));
          c *= 1.0 - cl * 0.28;
        }
        diffuseColor.rgb *= c;`,
      );
  };
  m.customProgramCacheKey = () => `ground${clouds ? 1 : 0}`;
  return m;
}

/** 물: 일렁이는 물결 + 가장자리 거품 + 반짝임. uv 중심에서 거리로 모양을 정한다 */
export function makeWaterMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: GLOBAL.uTime },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec2 vW;
      void main(){ vUv = uv; vec4 wp = modelMatrix * vec4(position,1.0); vW = wp.xz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; varying vec2 vUv; varying vec2 vW;
      ${NOISE_GLSL}
      void main(){
        vec2 p = vUv * 2.0 - 1.0;
        float d = length(p) + (fbm(vW * 0.6) - 0.5) * 0.18;
        if (d > 1.0) discard;
        float wave = fbm(vW * 0.9 + vec2(uTime * 0.12, uTime * 0.08)) + fbm(vW * 1.7 - vec2(uTime * 0.1, -uTime * 0.05)) * 0.5;
        // 가운데는 깊고 진한 청록, 가장자리로 갈수록 얕고 밝게
        vec3 deep = vec3(0.006, 0.045, 0.085);
        vec3 shallow = vec3(0.04, 0.19, 0.23);
        vec3 col = mix(deep, shallow, smoothstep(0.35, 0.95, d));
        col += vec3(0.03, 0.07, 0.09) * smoothstep(0.75, 1.15, wave);
        float spark = smoothstep(0.95, 1.0, vnoise(vW * 6.0 + uTime * 0.9)) * 1.2;
        col += vec3(spark);
        float foam = smoothstep(0.9, 0.98, d) * (0.5 + 0.5 * sin(uTime * 2.0 + d * 30.0));
        col = mix(col, vec3(0.75, 0.85, 0.85), foam * 0.45);
        gl_FragColor = vec4(col, 0.9);
        #include <colorspace_fragment>
      }`,
  });
}
