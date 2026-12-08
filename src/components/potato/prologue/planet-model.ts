import {Mesh,PlaneGeometry,ShaderMaterial,Vector3,Vector4,type Texture} from 'three';
import {orbitArt} from './orbit-art';

const {width,height,buds} = orbitArt;
const aspect = width / height;
const center = new Vector3((1035 - width / 2) / height,(height / 2 - 477) / height,0);
const turn = .54;
const cos = Math.cos(turn);
const sin = Math.sin(turn);

// This shallow surface keeps the painted silhouette at rest and gives the
// near-side marks a little parallax when the camera turns around it.
function relief(x:number,y:number) {
  const along = (x*cos + y*sin) / .633;
  const across = (-x*sin + y*cos) / .369;
  return Math.max(0,1 - along*along - across*across)**.85 * .154;
}

const vertexShader = `
  varying vec2 paintingUv;
  void main() {
    paintingUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }
`;

const fragmentShader = `
  uniform sampler2D painting;
  uniform vec4 shoot;
  uniform float opening;
  uniform float sway;
  varying vec2 paintingUv;
  void main() {
    vec2 offset = (paintingUv - shoot.xy) / shoot.zw;
    float leaf = (1.-smoothstep(.22,1.,length(offset))) * smoothstep(-.62,.27,offset.y);
    vec2 gesture = vec2(sway * shoot.z * .29,opening * shoot.w * .55);
    vec4 paint = texture2D(painting,paintingUv - leaf*gesture);
    paint.rgb *= 1. + .075*leaf*opening;
    gl_FragColor = paint;
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function createPlanetModel(texture: Texture,compact:boolean) {
  const surface = new PlaneGeometry(aspect,1,compact ? 36 : 64,compact ? 22 : 38)
    .translate(-center.x,-center.y,0);
  const vertices = surface.attributes.position;
  for (let index=0;index<vertices.count;index++) {
    vertices.setZ(index,relief(vertices.getX(index),vertices.getY(index)));
  }
  function socketAt(x:number,y:number) {
    const horizontal = (x - width / 2) / height - center.x;
    const vertical = .5 - y / height - center.y;
    return new Vector3(horizontal,vertical,relief(horizontal,vertical));
  }
  const sockets = buds.map(([x,y]) => socketAt(x,y));
  const finaleSocket = socketAt(...orbitArt.finaleBud);
  const zones = buds.map(([x,y,radiusX,radiusY]) => new Vector4(x/width,1-y/height,radiusX/width,radiusY/height));
  const uniforms = {
    painting:{value:texture},
    shoot:{value:zones[0]},
    opening:{value:0},
    sway:{value:0},
  };
  const material = new ShaderMaterial({vertexShader,fragmentShader,uniforms,transparent:true,depthWrite:false});
  const model = new Mesh(surface,material);
  model.position.copy(center);
  model.renderOrder = 1;
  let recent = -1;
  let strength = 0;

  function move(time:number,controls:HTMLElement[],travel:number) {
    const pointed = controls.findIndex(control => control.matches(':hover,:focus-visible'));
    const active = pointed >= 0 ? pointed : controls.findIndex(control => control.getAttribute('aria-pressed') === 'true');
    if (active >= 0 && recent !== active) {
      recent = active;
      uniforms.shoot.value = zones[active];
      strength = 0;
    }
    strength += ((active >= 0 ? 1 : 0) - strength) * .18;
    uniforms.opening.value = strength * (1 - travel);
    uniforms.sway.value = uniforms.opening.value * (.43 + .57 * Math.sin(time*2.1 + recent));
    for (const [index,control] of controls.entries()) {
      const engaged = String(index === active);
      if (control.dataset.prologueEngaged !== engaged) control.dataset.prologueEngaged = engaged;
    }
  }

  function dispose() {
    surface.dispose();
    material.dispose();
  }

  return {model,sockets,finaleSocket,move,dispose};
}
