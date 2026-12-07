import {
  BufferAttribute, BufferGeometry, Color, Mesh, MeshBasicMaterial, OrthographicCamera,
  PlaneGeometry, Points, PointsMaterial, Scene, SRGBColorSpace, TextureLoader, Vector3, WebGLRenderer,
} from 'three';

const art = '/art/prologue/';
const width = 1672;
const height = 941;
const aspect = width / height;
const pins = [[855,298],[603,358],[1254,200],[1212,453],[618,568]] as const;
const clamp = (value: number) => Math.min(1,Math.max(0,value));
const portion = (value: number,start: number,end: number) => clamp((value - start) / (end - start));

function smooth(value: number,start: number,end: number) {
  const mix = portion(value,start,end);
  return mix * mix * (3 - 2 * mix);
}

function rise(value: number,start: number,end: number) {
  const remaining = 1 - portion(value,start,end);
  return 1 - remaining ** 3;
}

function noise(seed: number) {
  const value = Math.sin(seed * 818.7 + 27.61) * 17384.231;
  return value - Math.floor(value);
}

function stars(compact: boolean) {
  const count = compact ? 43 : 108;
  const positions = new Float32Array(count * 3);
  for (let index = 0; index < count; index++) {
    positions[index * 3] = (noise(index * 4) - .5) * aspect * 1.45;
    positions[index * 3 + 1] = (noise(index * 4 + 1) - .5) * 1.45;
    positions[index * 3 + 2] = -.12 + noise(index * 4 + 2) * .08;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position',new BufferAttribute(positions,3));
  const material = new PointsMaterial({
    color:0xffd99c, size:compact ? 1.1 : 1.5, transparent:true, opacity:.6, sizeAttenuation:false,
  });
  return new Points(geometry,material);
}

function soil(compact: boolean) {
  const count = compact ? 20 : 58;
  const positions = new BufferAttribute(new Float32Array(count * 3),3);
  const colors = new Float32Array(count * 3);
  const shades = [0x67432a,0xa67046,0xd19b59,0x513622].map(tone => new Color(tone));
  for (let index = 0; index < count; index++) {
    shades[index % shades.length].toArray(colors,index * 3);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position',positions);
  geometry.setAttribute('color',new BufferAttribute(colors,3));
  const material = new PointsMaterial({
    vertexColors:true, size:compact ? 2.25 : 3.2, sizeAttenuation:false, transparent:true, depthTest:false,
  });
  const points = new Points(geometry,material);
  points.frustumCulled = false;
  points.visible = false;
  return {positions,points};
}

export async function mountPrologue(
  root: HTMLElement, canvas: HTMLCanvasElement, context: WebGL2RenderingContext,
  compact: boolean, current: () => boolean,
) {
  const track = root.querySelector<HTMLElement>('[data-prologue-track]');
  const view = root.querySelector<HTMLElement>('[data-prologue-view]');
  const surface = root.querySelector<HTMLElement>('[data-prologue-render]');
  if (!track || !view || !surface) return;
  const posterElements = Array.from(view.querySelectorAll<HTMLImageElement>('img[data-art]'));
  const loader = new TextureLoader();
  const results = await Promise.allSettled([
    loader.loadAsync(art + 'sky.webp'),
    loader.loadAsync(art + 'planet.webp'),
    Promise.all(posterElements.map(image => {
      image.src = art + image.dataset.art + '.webp';
      return image.decode();
    })),
  ] as const);
  const [skyResult,planetResult,painted] = results;
  if (skyResult.status !== 'fulfilled' || planetResult.status !== 'fulfilled' ||
      painted.status !== 'fulfilled' || !current() || root.getBoundingClientRect().top < -innerHeight * .7) {
    if (skyResult.status === 'fulfilled') skyResult.value.dispose();
    if (planetResult.status === 'fulfilled') planetResult.value.dispose();
    return;
  }
  const sky = skyResult.value;
  const planet = planetResult.value;
  sky.colorSpace = planet.colorSpace = SRGBColorSpace;

  const renderer = new WebGLRenderer({canvas,context,alpha:true});
  renderer.setClearColor(0x0b1017,0);
  renderer.setPixelRatio(Math.min(devicePixelRatio,compact ? 1 : 1.5));
  const scene = new Scene();
  const camera = new OrthographicCamera(-aspect / 2,aspect / 2,.5,-.5,.01,30);
  camera.position.z = 3;
  const space = new Mesh(new PlaneGeometry(aspect,1),new MeshBasicMaterial({map:sky,toneMapped:false}));
  space.position.z = -.2;
  scene.add(space);

  const pivotX = (1035 / width - .5) * aspect;
  const pivotY = .5 - 477 / height;
  const globe = new Mesh(
    new PlaneGeometry(aspect,1).translate(-pivotX,-pivotY,0),
    new MeshBasicMaterial({map:planet,transparent:true,toneMapped:false,depthWrite:false}),
  );
  globe.position.set(pivotX,pivotY,0);
  globe.renderOrder = 1;
  scene.add(globe);
  const starlight = stars(compact);
  const grit = soil(compact);
  starlight.renderOrder = 0;
  grit.points.renderOrder = 2;
  scene.add(starlight,grit.points);

  const controls = [...root.querySelectorAll<HTMLElement>('[data-prologue-sprout]')];
  const pinWorld = pins.map(([x,y]) => new Vector3((x / width - .5) * aspect - pivotX,.5 - y / height - pivotY,0));
  const projected = new Vector3();
  let pointer = 0;
  let look = 0;
  let frame = 0;
  let lastProgress = -1;
  let lastShot = '';
  let lastLook = 0;
  let needsPaint = true;
  let disposed = false;
  const startTime = performance.now();

  function queue() {
    if (!frame && !disposed) frame = requestAnimationFrame(paint);
  }

  function paint(now: number) {
    frame = 0;
    const bounds = track!.getBoundingClientRect();
    const visible = bounds.top < innerHeight && bounds.bottom > 0;
    if (!visible) return;
    const progress = clamp(-bounds.top / Math.max(1,bounds.height - view!.offsetHeight));
    const orbit = progress < .55;
    look += (pointer - look) * .145;
    const adjusting = Math.abs(pointer - look) > .003;
    const progressed = needsPaint || lastProgress !== progress;
    if (!progressed && !orbit && !adjusting && Math.abs(look - lastLook) < .001) return;
    needsPaint = false;
    lastProgress = progress;
    lastLook = look;

    const shot = progress < .12 ? 'orbit' : progress < .29 ? 'descent'
      : progress < .59 ? 'clouds' : progress < .82 ? 'ground' : 'arrival';
    if (lastShot !== shot) {
      root.dataset.prologueShot = shot;
      lastShot = shot;
    }
    const travel = smooth(progress,.059,.43);
    const yaw = Math.sin((now - startTime) / 6500) * .16 + look * .038;
    globe.rotation.set(.025 * Math.sin((now - startTime) / 8200),yaw * (1 - travel),-.012 * Math.sin((now - startTime) / 6100));
    globe.position.y = pivotY + .008 * Math.sin((now - startTime) / 7800) * (1 - travel);
    camera.zoom = orbit ? 1 + travel ** 2 * 11.2 : 1;
    camera.position.x = orbit ? (pins[0][0] / width - .5) * aspect * travel : 0;
    camera.position.y = orbit ? (.5 - pins[0][1] / height) * travel : 0;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    globe.updateMatrixWorld();

    const aperture = smooth(progress,.207,.503);
    const descent = smooth(progress,.345,.609);
    const landScale = 1 + (1 - descent) * 2.55;
    const cloudPass = portion(progress,.265,.603);
    const bulge = Math.sin(Math.PI * portion(progress,.558,.695));
    const cloudY = 31.7 + travel * 16;
    if (progressed) view!.setAttribute('style',[
      '--atmosphere-w:' + (.2 + 165 * aperture) + '%',
      '--atmosphere-h:' + (.3 + 195 * aperture) + '%',
      '--atmosphere-y:' + cloudY + '%',
      '--atmosphere-alpha:' + smooth(progress,.211,.312),
      '--ground-tint:' + (smooth(progress,.43,.64) * 100) + '%',
      '--land-scale:' + landScale,
      '--land-x:' + ((1 - descent) * landScale * 8.5) + '%',
      '--land-y:' + ((1 - descent) * landScale * 29) + '%',
      '--cloud-alpha:' + (Math.sin(Math.PI * cloudPass) * .64),
      '--cloud-scale:' + (1.05 + cloudPass * 1.9),
      '--cloud-x:' + (-cloudPass * 12) + '%',
      '--cloud-y:' + (-cloudPass * 30) + '%',
      '--mound-alpha:' + bulge,
      '--mound-y:' + (-bulge * 4.8) + '%',
      '--mound-scale:' + (1 + bulge * .28),
      '--god-y:' + ((1 - rise(progress,.623,.775)) * 81) + '%',
      '--fingerling-y:' + ((1 - rise(progress,.735,.775)) * 18) + '%',
      '--pip-y:' + ((1 - rise(progress,.762,.805)) * 17) + '%',
      '--sweet-y:' + ((1 - rise(progress,.791,.832)) * 20) + '%',
    ].join(';'));
    if (!orbit) view!.style.setProperty('--god-gaze',(smooth(progress,.72,.83) * look * .86) + 'deg');
    if (progressed) {
      root.style.setProperty('--orbit-hud',String(1 - smooth(progress,.07,.21)));
      root.style.setProperty('--first-question',String(smooth(progress,.772,.817)));
      root.style.setProperty('--second-question',String(smooth(progress,.799,.84)));
      root.style.setProperty('--third-question',String(smooth(progress,.827,.875)));
    }

    if (progress < .23) {
      controls.forEach((control,index) => {
        projected.copy(pinWorld[index]);
        globe.localToWorld(projected).project(camera);
        control.style.setProperty('--pin-x',((projected.x + 1) * 50) + '%');
        control.style.setProperty('--pin-y',((1 - projected.y) * 50) + '%');
      });
    }

    const dirtTime = portion(progress,.628,.765);
    grit.points.visible = dirtTime > 0 && dirtTime < 1;
    if (grit.points.visible) {
      grit.points.material.opacity = 1 - smooth(dirtTime,.50,1);
      for (let index = 0; index < grit.positions.count; index++) {
        const originX = (noise(index * 5 + 9) - .5) * .27;
        const sideways = (noise(index * 5 + 11) - .5) * 1.35;
        const speed = .36 + noise(index * 5 + 12) * .78;
        const elapsed = Math.max(0,dirtTime - noise(index * 5 + 13) * .14);
        grit.positions.setXYZ(index,.156 + originX + sideways * elapsed,
          -.235 + speed * elapsed - .92 * elapsed ** 2, .18);
      }
      grit.positions.needsUpdate = true;
    }
    space.visible = globe.visible = starlight.visible = orbit;
    starlight.material.opacity = .45 + .25 * travel;
    starlight.position.x = -.012 * look * (1 - travel);
    renderer.render(scene,camera);
    if (orbit || adjusting) queue();
  }

  function resize() {
    if (disposed) return;
    renderer.setSize(Math.max(1,surface!.clientWidth),Math.max(1,surface!.clientHeight),false);
    needsPaint = true;
    queue();
  }

  function lookAtPointer(event: PointerEvent) {
    if (event.pointerType !== 'mouse') return;
    pointer = (event.clientX / innerWidth - .5) * 2;
    queue();
  }

  function resetLook() {
    pointer = 0;
    queue();
  }

  function onLoss(event: Event) {
    event.preventDefault();
    dispose();
  }

  const observer = new ResizeObserver(resize);
  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    observer.disconnect();
    window.removeEventListener('scroll',queue);
    root.removeEventListener('pointermove',lookAtPointer);
    root.removeEventListener('pointerleave',resetLook);
    canvas.removeEventListener('webglcontextlost',onLoss);
    canvas.remove();
    for (const object of [space,globe,starlight,grit.points]) {
      object.geometry.dispose();
      object.material.dispose();
    }
    sky.dispose();
    planet.dispose();
    renderer.dispose();
    root.dataset.prologueMotion = 'static';
    delete root.dataset.prologueShot;
    view!.removeAttribute('style');
    root.style.removeProperty('--orbit-hud');
    root.style.removeProperty('--first-question');
    root.style.removeProperty('--second-question');
    root.style.removeProperty('--third-question');
    for (const control of controls) {
      control.style.removeProperty('--pin-x');
      control.style.removeProperty('--pin-y');
    }
  }

  surface.append(canvas);
  root.dataset.prologueMotion = 'moving';
  renderer.setSize(Math.max(1,surface.clientWidth),Math.max(1,surface.clientHeight),false);
  paint(startTime);
  performance.mark('prologue-scene-ready');
  observer.observe(surface);
  window.addEventListener('scroll',queue,{passive:true});
  root.addEventListener('pointermove',lookAtPointer,{passive:true});
  root.addEventListener('pointerleave',resetLook,{passive:true});
  canvas.addEventListener('webglcontextlost',onLoss);
  return dispose;
}
