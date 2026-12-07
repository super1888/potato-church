import {
  AmbientLight, BufferAttribute, BufferGeometry, CatmullRomCurve3, DirectionalLight, DoubleSide,
  Group, Mesh, MeshStandardMaterial, Points, PointsMaterial, RepeatWrapping, ShaderMaterial,
  SphereGeometry, TubeGeometry, Vector3, type Texture,
} from 'three';

const height = 941;
const radii = new Vector3(.65,.37,.36);
const axis = new Vector3(0,0,1);
const up = new Vector3(0,1,0);
const slant = .54;
const center = new Vector3((1035 - 836) / height,(470.5 - 477) / height,0);
const places = [[855,302],[632,379],[1254,204],[1212,453],[618,568]] as const;
const eyes = places.map(([x,y]) => {
  const point = new Vector3((x - 1035) / height,(477 - y) / height,0)
    .applyAxisAngle(axis,-slant).divide(radii);
  point.multiplyScalar(Math.min(1,.91 / point.length()));
  point.z = Math.sqrt(1 - point.lengthSq());
  return point;
});

function shape(direction: Vector3) {
  const {x,y,z} = direction;
  let profile = 1 + .047 * Math.sin(x * 4 + y * 3 + z * 2) * Math.cos(z * 3 - y * 2)
    + .022 * Math.sin(y * 8 + x * 7) * Math.cos(z * 7);
  for (const [index,eye] of eyes.entries()) {
    const distance = direction.distanceToSquared(eye);
    profile -= (.064 + index % 3 * .010) * Math.exp(-distance / .006);
    profile += .012 * Math.exp(-(((Math.sqrt(distance) - .091) / .036) ** 2));
  }
  return new Vector3(
    radii.x * x * profile + .031 * (y ** 2 - .28),
    radii.y * y * profile * (1 + .12 * x) - .040 * (x ** 2 - .40),
    radii.z * z * profile * (1 + .07 * x),
  );
}

const vertexShader = `
  varying vec3 localPoint;
  varying vec3 localNormal;
  varying vec3 worldPoint;
  varying vec3 viewNormal;
  void main() {
    localPoint = position;
    localNormal = normal;
    vec4 point = modelViewMatrix * vec4(position,1.);
    worldPoint = point.xyz;
    viewNormal = normalMatrix * normal;
    gl_Position = projectionMatrix * point;
  }
`;

const fragmentShader = `
  uniform sampler2D skin;
  uniform vec3 eyes[5];
  varying vec3 localPoint;
  varying vec3 localNormal;
  varying vec3 worldPoint;
  varying vec3 viewNormal;

  float hash(vec3 p) {
    p = fract(p * .3183099 + vec3(.13,.27,.51));
    p *= 17.;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float noise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(
      mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
      mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),
      f.z
    );
  }
  vec3 albedo(vec3 p,vec3 n) {
    vec3 weight = pow(abs(n),vec3(5.));
    weight /= (weight.x + weight.y + weight.z);
    return texture2D(skin,p.zy+vec2(.47,.16)).rgb * weight.x
      + texture2D(skin,p.xz+vec2(.29,.71)).rgb * weight.y
      + texture2D(skin,p.xy+vec2(.54,.49)).rgb * weight.z;
  }
  vec3 texturedNormal(vec3 n,float relief) {
    vec3 dx = dFdx(worldPoint);
    vec3 dy = dFdy(worldPoint);
    vec3 sx = cross(dy,n);
    vec3 sy = cross(n,dx);
    float determinant = dot(dx,sx);
    vec3 gradient = sign(determinant) * (dFdx(relief)*sx+dFdy(relief)*sy);
    return normalize(abs(determinant)*n-gradient);
  }
  void main() {
    vec3 color = albedo(localPoint * .98,normalize(localNormal));
    float broad = noise(localPoint * 8. + 6.);
    float grain = noise(localPoint * 28. + 3.);
    float earth = smoothstep(.49,.77,broad*.80+grain*.20);
    color *= mix(vec3(.95,.87,.75),vec3(.41,.30,.23),earth*.89);
    float pits = smoothstep(.65,.83,noise(localPoint * 107.)) * smoothstep(.42,.69,grain);
    color *= 1. - pits*.24;

    vec3 direction = normalize(localPoint / vec3(.65,.37,.36));
    for (int index=0;index<5;index++) {
      vec3 delta = direction-eyes[index];
      float gap = dot(delta,delta);
      color *= mix(vec3(.26,.16,.09),vec3(1.),smoothstep(.001,.018,gap));
    }
    float relief = (dot(color,vec3(.24,.61,.15)) + grain*.04) * .006;
    vec3 base = normalize(viewNormal);
    vec3 n = texturedNormal(base,relief);
    vec3 light = normalize(vec3(-.63,.78,.38));
    vec3 bounce = normalize(vec3(.57,-.23,-.11));
    float diffuse = max(0.,dot(light,n));
    float softFill = max(0.,dot(n,bounce));
    float edge = pow(1.-max(0.,base.z),3.7) * softFill;
    float matte = pow(max(0.,dot(n,normalize(light+vec3(0,0,1)))),14.)*.026;
    vec3 luminance = vec3(.069,.074,.101) + diffuse*vec3(1.12,1.04,.86)
      + softFill * vec3(.082,.095,.16);
    gl_FragColor = vec4(color * luminance + matte*vec3(1.,.82,.63) + edge*vec3(.016,.034,.065),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function foldedLeaf() {
  const points:number[] = [];
  const shades:number[] = [];
  const faces:number[] = [];
  const rows = 9;
  const columns = 5;
  const sideSize = rows * columns;
  for (const side of [1,-1]) {
    for (let row = 0; row < rows; row++) {
      const progress = row / (rows - 1);
      const taper = Math.sin(progress * Math.PI);
      const width = .29 * taper ** .76;
      for (let column = 0; column < columns; column++) {
        const across = column / (columns - 1) * 2 - 1;
        const ridge = (1 - across ** 2) * taper;
        points.push(
          across*width + progress**2*.12,
          progress + across*width*.15,
          progress**2*.28 + ridge*.24 + across*taper*.068 + side*ridge*.035,
        );
        const brightness = .83 + ridge*.13 + progress*.04;
        shades.push(brightness,brightness,brightness*(.93 + progress*.07));
      }
    }
  }
  for (const offset of [0,sideSize]) {
    for (let row = 0; row < rows - 1; row++) {
      for (let column = 0; column < columns - 1; column++) {
        const a = offset + row*columns + column;
        const b = a + columns;
        if (offset === 0) faces.push(a,a+1,b+1,a,b+1,b);
        else faces.push(a,b+1,a+1,a,b,b+1);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position',new BufferAttribute(new Float32Array(points),3));
  geometry.setAttribute('color',new BufferAttribute(new Float32Array(shades),3));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  return geometry;
}

function taperedStem(curve: CatmullRomCurve3) {
  const segments = 10;
  const sides = 7;
  const geometry = new TubeGeometry(curve,segments,.005,sides,false);
  const positions = geometry.attributes.position;
  const point = new Vector3();
  for (let index = 0; index <= segments; index++) {
    const progress = index / segments;
    const center = curve.getPointAt(progress);
    for (let side = 0; side <= sides; side++) {
      const position = index * (sides + 1) + side;
      point.fromBufferAttribute(positions,position).sub(center).multiplyScalar(1.4 - progress*1.32).add(center);
      positions.setXYZ(position,point.x,point.y,point.z);
    }
  }
  geometry.computeVertexNormals();
  return geometry;
}

export function createPlanetModel(texture: Texture,compact: boolean,count: number) {
  texture.wrapS = texture.wrapT = RepeatWrapping;
  const model = new Group();
  model.position.copy(center);
  model.rotation.z = slant;
  model.scale.setScalar(.93);
  const shell = new SphereGeometry(1,compact ? 76 : 120,compact ? 48 : 80);
  const positions = shell.attributes.position;
  const direction = new Vector3();
  for (let index = 0; index < positions.count; index++) {
    direction.fromBufferAttribute(positions,index).normalize();
    const position = shape(direction);
    positions.setXYZ(index,position.x,position.y,position.z);
  }
  shell.computeVertexNormals();
  const body = new Mesh(shell,new ShaderMaterial({
    vertexShader,fragmentShader,uniforms:{skin:{value:texture},eyes:{value:eyes}},
  }));
  model.add(body);

  const stem = new MeshStandardMaterial({color:0xb0a651,roughness:.94});
  const leaf = new MeshStandardMaterial({
    color:0xabb85d,emissive:0x33340a,emissiveIntensity:.4,roughness:.86,side:DoubleSide,vertexColors:true,
  });
  const tip = new MeshStandardMaterial({
    color:0xd7cb7a,emissive:0x65501b,emissiveIntensity:.5,roughness:.89,side:DoubleSide,vertexColors:true,
  });
  const blade = foldedLeaf();
  const branches = eyes.slice(0,count).map((eye,index) => {
    const socket = new Group();
    const normal = eye.clone().divide(radii).normalize();
    socket.position.copy(shape(eye)).addScaledVector(normal,.002);
    socket.quaternion.setFromUnitVectors(up,normal.clone().multiplyScalar(.7).addScaledVector(up,.8).normalize());
    const growth = new Group();
    socket.add(growth);

    const stemLength = [.089,.065,.077,.065,.077][index];
    const twist = [-.013,.014,.021,-.010,.012][index];
    const curve = new CatmullRomCurve3([
      new Vector3(),new Vector3(twist*.21,stemLength*.29,-.003),
      new Vector3(twist*.55,stemLength*.67,.001),new Vector3(twist,stemLength,.008),
    ]);
    growth.add(new Mesh(taperedStem(curve),stem));
    const leaves = [.34,.53,.72,.88].map((origin,leafIndex) => {
      const node = new Mesh(blade,leafIndex < 2 ? leaf : tip);
      node.position.copy(curve.getPointAt(origin));
      const length = stemLength * (.47 - leafIndex * .053);
      node.scale.set(length*.93,length,length);
      node.rotation.y = index*.46 + leafIndex*2.4;
      const curl = [-1.02,.91,-.60,.52][leafIndex];
      node.rotation.z = curl;
      node.rotation.x = [.29,.44,-.27,.12][leafIndex];
      growth.add(node);
      return {node,curl};
    });
    const crown = new Vector3(twist*.75,stemLength*.58,.005);
    model.add(socket);
    return {socket,growth,normal,leaves,crown,focus:0};
  });

  const countDust = compact ? 9 : 18;
  const dustPosition = new BufferAttribute(new Float32Array(countDust * 3),3);
  const dustGeometry = new BufferGeometry();
  dustGeometry.setAttribute('position',dustPosition);
  const dust = new Points(dustGeometry,new PointsMaterial({
    color:0xffdc97,size:compact ? 1.55 : 2.05,sizeAttenuation:false,transparent:true,depthWrite:false,
  }));
  dust.frustumCulled = false;
  dust.visible = false;
  model.add(dust);

  const ambient = new AmbientLight(0xbac7d8,.72);
  const sunlight = new DirectionalLight(0xffce88,2.22);
  sunlight.position.set(-3,4,4);
  const anchor = new Vector3();
  let selected = -1;
  let pulseStart = -Infinity;

  function move(time: number,controls: HTMLElement[],follow: number) {
    const choice = controls.findIndex(control => control.getAttribute('aria-pressed') === 'true');
    if (choice !== selected) {
      if (choice >= 0 && time > .18) pulseStart = time;
      selected = choice;
    }
    for (const [index,branch] of branches.entries()) {
      const visible = controls[index].matches(':hover, :focus-visible') || index === selected;
      branch.focus += ((visible ? 1 : 0) - branch.focus)*.18;
      const breeze = Math.sin(time*1.46 + index*1.68);
      branch.growth.rotation.z = breeze*.075*(1 - follow) + branch.focus*-.17;
      branch.growth.rotation.x = Math.sin(time*1.12 + index*2.13)*.06;
      branch.growth.scale.setScalar(1 + branch.focus*.26);
      for (const {node,curl} of branch.leaves) {
        node.rotation.z = curl * (1 + branch.focus*.52) + breeze*.05;
      }
      const engaged = String(visible);
      if (controls[index].dataset.prologueEngaged !== engaged) controls[index].dataset.prologueEngaged = engaged;
    }
    const age = (time - pulseStart) / .85;
    dust.visible = selected >= 0 && age >= 0 && age < 1 && follow < .25;
    if (dust.visible) {
      const {socket,normal} = branches[selected];
      dust.material.opacity = (1 - age) * .86;
      anchor.copy(socket.position);
      for (let index = 0; index < countDust; index++) {
        const angle = index * 2.39996;
        const speed = .067 + (index % 7) * .010;
        dustPosition.setXYZ(index,
          anchor.x + normal.x*.048 + Math.cos(angle)*age*speed,
          anchor.y + normal.y*.048 + (.043 + Math.sin(angle)*speed)*age,
          anchor.z + normal.z*.055 + (.025 + index % 5*.009)*age,
        );
      }
      dustPosition.needsUpdate = true;
    }
  }

  function dispose() {
    shell.dispose();
    body.material.dispose();
    for (const branch of branches) {
      branch.growth.traverse(node => {
        if (node instanceof Mesh && node.geometry !== blade) node.geometry.dispose();
      });
    }
    blade.dispose();
    stem.dispose();
    leaf.dispose();
    tip.dispose();
    dustGeometry.dispose();
    dust.material.dispose();
  }

  return {model,branches,lights:[ambient,sunlight],move,dispose,slant};
}
