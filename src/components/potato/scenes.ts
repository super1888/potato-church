import {
  AmbientLight, BackSide, BoxGeometry, BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry,
  DataTexture, DirectionalLight, DoubleSide, Group, Mesh, MeshBasicMaterial, MeshToonMaterial,
  NearestFilter, Object3D, PerspectiveCamera, RedFormat, Scene, Shape, ShapeGeometry, SphereGeometry,
  TorusGeometry, TubeGeometry, Vector3, WebGLRenderer, type Material,
} from 'three';
import type {Scene as SceneName} from './Art';

const ink = '#361945';
const colors = {
  orange:'#ffad40', butter:'#ffd15d', pink:'#f9989f', lime:'#cde968', leaf:'#9ec945',
  purple:'#8753d9', lavender:'#cb9efb', mint:'#8bdfb4', cream:'#fff5d1',
};
const clamp = (value:number,min=0,max=1) => Math.min(max,Math.max(min,value));
const wave = (time:number,rate:number,phase=0) => Math.sin(time * rate + phase);

function modelKit(small:boolean) {
  const resources = new Set<{dispose:() => void}>();
  const keep = <T extends {dispose:() => void}>(value:T) => {resources.add(value);return value;};
  const sphere = keep(new SphereGeometry(1,small ? 18 : 28,small ? 13 : 21));
  const potato = keep(sphere.clone());
  const vertices = potato.getAttribute('position');
  for (let index=0;index<vertices.count;index++) {
    const x=vertices.getX(index), y=vertices.getY(index), z=vertices.getZ(index);
    const bend = 1 + .105 * Math.sin(3.2*x + 2.8*y - .8*z) * Math.cos(4.6*z - 2*y);
    vertices.setXYZ(index,x*bend*(1-.09*y),y*bend+.045*x,z*bend*(1-.07*y));
  }
  potato.computeVertexNormals();
  const ramp = keep(new DataTexture(new Uint8Array([79,144,206,255]),4,1,RedFormat));
  ramp.minFilter = ramp.magFilter = NearestFilter;
  ramp.needsUpdate = true;
  const contour = keep(new MeshBasicMaterial({color:ink,side:BackSide}));
  const paints = new Map<string,Material>();
  function paint(color:string,flat=false) {
    const key = color + (flat ? ':flat' : '');
    let material = paints.get(key);
    if (!material) {
      material = keep(flat ? new MeshBasicMaterial({color,side:DoubleSide}) : new MeshToonMaterial({color,gradientMap:ramp}));
      paints.set(key,material);
    }
    return material;
  }
  function shape(geometry:BufferGeometry,material:Material,line=.034) {
    const mesh = new Mesh(geometry,material);
    if (line) {
      const outline = new Mesh(geometry,contour);
      outline.scale.setScalar(1 + line);
      mesh.add(outline);
    }
    return mesh;
  }
  function blob(parent:Object3D,color:string,x:number,y:number,z:number,sx:number,sy:number,sz:number,line=.035) {
    const mesh = shape(sphere,paint(color),line);
    mesh.position.set(x,y,z);
    mesh.scale.set(sx,sy,sz);
    parent.add(mesh);
    return mesh;
  }
  function tube(parent:Object3D,points:number[][],color:string,thickness=.024,closed=false) {
    const path = new CatmullRomCurve3(points.map(([x,y,z]) => new Vector3(x,y,z)),closed);
    const mesh = shape(keep(new TubeGeometry(path,small ? 12 : 22,thickness,6,closed)),paint(color,true),0);
    parent.add(mesh);
    return mesh;
  }
  function ring(parent:Object3D,color:string,r:number,thickness:number) {
    const item = shape(keep(new TorusGeometry(r,thickness,7,small ? 48 : 88)),paint(color,true),0);
    parent.add(item);
    return item;
  }
  const flare = new Shape();
  for (let i=0;i<8;i++) {
    const angle = Math.PI * i / 4;
    const radius = i % 2 ? .24 : 1;
    if (i === 0) flare.moveTo(radius,0);
    else flare.lineTo(radius * Math.cos(angle),radius * Math.sin(angle));
  }
  flare.closePath();
  const starGeo = keep(new ShapeGeometry(flare));
  function star(parent:Object3D,color:string,x:number,y:number,z:number,size:number) {
    const mesh = shape(starGeo,paint(color,true),0);
    mesh.position.set(x,y,z);
    mesh.scale.setScalar(size);
    parent.add(mesh);
    return mesh;
  }
  function leaf(parent:Object3D,x:number,y:number,z:number,size:number,angle:number,color=colors.leaf) {
    const mesh = blob(parent,color,x,y,z,size*.41,size,size*.24);
    mesh.rotation.z = angle;
    return mesh;
  }
  function sprout(parent:Object3D,size=1) {
    const tuft = new Group();
    tuft.position.set(-.075,.83,-.015);
    const stem = blob(tuft,'#83a735',0,.17,0,.077,.23,.07);
    stem.rotation.z = .15;
    leaf(tuft,-.16,.34,0,.22,.97);
    leaf(tuft,.13,.41,.01,.27,-.76,colors.lime);
    tuft.scale.setScalar(size);
    parent.add(tuft);
    return tuft;
  }
  function character(color:string,divine=false) {
    const root = new Group();
    const bodyMat = keep(new MeshToonMaterial({color,gradientMap:ramp}));
    const body = shape(potato,bodyMat);
    body.scale.set(.87,1,.73);
    root.add(body);

    const arms = [-1,1].map(side => {
      const arm = new Group();
      arm.position.set(side*.69,-.19,-.015);
      arm.rotation.z = side*.61;
      const mitten = blob(arm,color,side*.18,-.13,0,.17,.31,.16);
      mitten.rotation.z = -side*.35;
      root.add(arm);
      const foot = blob(root,color,side*.39,-.9,.19,.28,.17,.36);
      foot.rotation.y = side*.19;
      return arm;
    });
    const eyes = [-1,1].map(side => {
      const eye = new Group();
      eye.position.set(side*.315,.173,.61);
      eye.rotation.y = side*.11;
      blob(eye,'#fff9e9',0,0,0,.242,.286,.132,.043);
      blob(eye,'#38244d',side*-.03,-.015,.116,.116,.159,.057,.018);
      blob(eye,'#fffdee',-.056,.048,.168,.044,.058,.021,0);
      blob(eye,'#c6a8ff',.029,-.067,.165,.019,.022,.012,0);
      root.add(eye);
      const cheek = blob(root,'#f77879',side*.469,-.155,.595,.16,.075,.026,0);
      cheek.rotation.y = side*.34;
      return eye;
    });
    const happyEyes = new Group();
    for (const side of [-1,1]) {
      tube(happyEyes,[[side*.315-.14,.14,.698],[side*.315,.24,.75],[side*.315+.14,.15,.7]],ink,.032);
    }
    root.add(happyEyes);
    const mouth = blob(root,ink,.035,-.33,.668,.188,.118,.043,0);
    const tongue = blob(root,'#ff829e',.049,-.373,.705,.107,.042,.016,0);
    const smallSmile = tube(root,[[-.15,-.277,.686],[.02,-.337,.731],[.17,-.263,.69]],ink,.035);
    const eyebrows = [-1,1].map(side => {
      const brow = new Group();
      brow.position.set(side*.314,.485,.593);
      tube(brow,[[-.11,-.01,0],[0,.034,.025],[.102,0,0]],ink,.025);
      root.add(brow);
      return brow;
    });
    const tuft = sprout(root,divine ? 1.27 : .87);
    for (const [x,y,z] of [[-.62,.38,.39],[.57,.49,.42],[-.55,-.46,.4],[.33,-.56,.56]]) {
      blob(root,'#b66353',x,y,z,.033,.039,.016,0);
    }
    if (divine) {
      const sash = blob(root,colors.purple,0,-.62,-.07,.9,.37,.69);
      sash.rotation.z = -.21;
      const left = blob(root,colors.lavender,-.57,-.49,.34,.37,.17,.22);
      left.rotation.z = -.41;
      const right = blob(root,colors.purple,.48,-.59,.4,.43,.18,.18);
      right.rotation.z = .25;
      star(root,'#ffed8c',.035,-.629,.681,.16);
    }
    function expression(kind:'idle'|'curious'|'talk'|'happy',blink:number) {
      const happy = kind === 'happy';
      happyEyes.visible = happy;
      eyes.forEach(eye => {
        eye.visible = !happy;
        eye.scale.y = blink * (kind === 'curious' ? 1.16 : 1);
      });
      mouth.visible = tongue.visible = kind === 'talk' || happy;
      mouth.scale.y = kind === 'talk' ? .15 : .105;
      smallSmile.visible = !mouth.visible;
      eyebrows[0].rotation.z = kind === 'talk' ? -.28 : .12;
      eyebrows[1].rotation.z = kind === 'curious' ? -.29 : kind === 'talk' ? .28 : -.12;
      eyebrows[1].position.y = kind === 'curious' ? .55 : .485;
    }
    expression('idle',1);
    return {root,arms,body:bodyMat,tuft,expression};
  }
  return {keep,shape,paint,blob,ring,star,potato,tube,sprout,character,dispose:() => resources.forEach(resource => resource.dispose())};
}

type Kit = ReturnType<typeof modelKit>;
type Animate = (time:number,progress:number,pose:number,age:number) => void;
type World = {group:Group; animate:Animate; anchors?:Object3D[]; distance?:number; height?:number};

function sparkles(kit:Kit,group:Group,small:boolean,count=24) {
  const sparks = Array.from({length:small ? Math.ceil(count*.47) : count},(_,index) => {
    const phi = index * 2.39996;
    const radius = 1.61 + ((index*139)%47)/24;
    const item = kit.star(group,index % 3 ? '#ffe4a3' : '#e0abff',
      Math.cos(phi)*radius,Math.sin(phi)*radius*.73,-.75 + (index%7)*.24,.036 + (index%5)*.023);
    return {item,size:item.scale.x};
  });
  return (time:number) => sparks.forEach(({item,size},index) => {
    item.rotation.z = .25 * time + index;
    item.scale.setScalar(size * (.8 + .25*wave(time,2.6,index)));
  });
}

function universe(kit:Kit,small:boolean,count:number):World {
  const group = new Group();
  const spin = new Group();
  const stone = kit.shape(kit.potato,kit.paint('#ffc353'),.035);
  stone.scale.set(1.83,1.47,1.29);
  spin.add(stone);
  for (let index=0;index<21;index++) {
    const longitude = index * 2.39996;
    const y = -1 + (index + .5)*2/21;
    const radius = Math.sqrt(1-y*y);
    const normal = new Vector3(Math.cos(longitude)*radius,y,Math.sin(longitude)*radius);
    const pit = new Group();
    pit.position.set(normal.x*1.76,normal.y*1.42,normal.z*1.245);
    pit.quaternion.setFromUnitVectors(new Vector3(0,0,1),normal);
    const scale = .61 + (index % 5)*.15;
    kit.blob(pit,'#e59b48',0,0,.018,.18*scale,.12*scale,.028,0);
    kit.blob(pit,'#ab634c',-.028,.012,.035,.095*scale,.071*scale,.024,0);
    kit.blob(pit,'#ffe18a',.068,-.052,.026,.055*scale,.032*scale,.021,0);
    spin.add(pit);
  }
  const locations = [[-.91,.48,.98],[.64,.73,1.03],[.25,-.62,1.16],[1.23,-.23,.94],[-.94,-.51,.91]];
  const anchors = locations.slice(0,count).map(([x,y,z],index) => {
    const stem = new Group();
    stem.position.set(x,y,z);
    stem.rotation.z = (index-2)*.21;
    const bud = kit.sprout(stem,.44);
    bud.position.set(0,-.012,.033);
    spin.add(stem);
    return stem;
  });
  group.add(spin);
  const orbit = new Group();
  orbit.rotation.set(1.18,-.13,-.31);
  kit.ring(orbit,'#ffe6a1',2.3,.047);
  kit.ring(orbit,'#f8b462',2.43,.021);
  kit.ring(orbit,'#cc9dff',2.6,.017);
  const moon = kit.blob(orbit,colors.pink,-2.31,0,.01,.24,.24,.24);
  kit.blob(group,'#a7d6ff',2.18,-1.02,-1,.16,.16,.16);
  kit.star(group,'#fff2aa',-2.33,.93,.1,.19);
  kit.star(group,'#d6ef98',1.92,1.21,.25,.19);
  group.add(orbit);
  const stars = sparkles(kit,group,small,32);
  return {group,anchors,distance:7.62,animate(time,progress) {
    spin.rotation.set(wave(time,.42)*.14,wave(time,.24)*.35 + progress*.15,time*.064-.14);
    spin.position.y = .1 + wave(time,.88)*.06;
    orbit.rotation.z = -.3 + wave(time,.4)*.075;
    moon.rotation.y = time*.75;
    stars(time);
  }};
}

function god(kit:Kit,small:boolean):World {
  const group = new Group();
  const lead = kit.character(colors.butter,true);
  const halo = kit.ring(group,'#ffdb88',1.62,.037);
  halo.position.set(0,.19,-.87);
  const haloThin = kit.ring(group,'#e6b3fb',1.94,.016);
  haloThin.position.copy(halo.position);
  const sashStar = kit.star(group,'#fcfaad',0,2.03,-.67,.17);
  group.add(lead.root);
  const fans = [-1,1,-1].map((side,index) => {
    const bean = kit.character([colors.pink,colors.orange,colors.butter][index]);
    bean.root.position.set(side*(index === 2 ? 1.94 : 1.68),index === 2 ? .15 : -1.03,.16);
    bean.root.scale.setScalar(index === 2 ? .33 : .48);
    group.add(bean.root);
    return bean;
  });
  const cloud = new Group();
  for (let i=0;i<8;i++) {
    kit.blob(cloud,i%2 ? '#d593eb' : '#b278d6',(i-3.5)*.5,-1.22+wave(i,2)*.17,-1.16,.53,.25,.28,0);
  }
  group.add(cloud);
  const stars = sparkles(kit,group,small,25);
  return {group,distance:7.83,animate(time,progress,pose,age) {
    const reaction = pose > 0 && age < 1.26;
    const reveal = clamp(progress*1.9);
    lead.root.position.y = -.64 + reveal*.88 + wave(time,1.8)*.105 + (reaction ? Math.sin(clamp(age)*Math.PI)*.25 : 0);
    lead.root.rotation.set(.025, wave(time,.58)*.12, reaction ? wave(age,9)*.095*(1-age/1.3) : wave(time,1.12)*.047);
    lead.root.scale.setScalar(.83 + reveal*.43);
    lead.arms.forEach((arm,i) => {arm.rotation.z = (i ? 1 : -1)*(.75 + (reaction ? .85 : 0));});
    lead.expression(reaction ? (age < .16 ? 'curious' : age < .84 ? 'talk' : 'happy') : 'idle',wave(time,2.6) > .98 ? .12 : 1);
    fans.forEach((fan,i) => {
      fan.root.position.y = (i === 2 ? .15 : -1.03) + wave(time,2,i)*.072 + (reaction ? Math.abs(wave(age,11,i))*.14 : 0);
      fan.root.rotation.z = wave(time,2,i)*.11;
      fan.expression(reaction ? 'curious' : 'idle',wave(time,2.2,i) > .97 ? .13 : 1);
    });
    sashStar.rotation.z = time*.43;
    cloud.position.x = wave(time,.56)*.12;
    cloud.scale.x = .78 + reveal*.25;
    stars(time);
  }};
}

function card(kit:Kit,small:boolean):World {
  const group = new Group();
  const bean = kit.character(colors.orange);
  group.add(bean.root);
  const stars = sparkles(kit,group,small,12);
  kit.star(group,'#9d68eb',-.97,.72,.05,.23);
  kit.star(group,'#fffdd6',1.04,-.27,.08,.24);
  kit.star(group,'#b091f9',1.21,.61,-.5,.158);
  return {group,distance:5.75,animate(time,_progress,pose,age) {
    bean.root.position.y = -.03 + wave(time,2)*.08;
    bean.root.rotation.z = .15 + wave(time,1.48)*.11;
    bean.root.rotation.y = wave(time,1.05)*.22;
    bean.expression(pose && age < .64 ? 'happy' : 'idle',wave(time,2.8) > .978 ? .1 : 1);
    stars(time);
  }};
}

function reply(kit:Kit,small:boolean):World {
  const group = new Group();
  const players = [kit.character(colors.orange),kit.character(colors.pink)];
  players.forEach((player,index) => {
    player.root.position.set(index ? 1.03 : -1.02,-.31,index ? -.17 : .15);
    player.root.scale.setScalar(index ? .91 : 1.02);
    group.add(player.root);
    kit.blob(group,'#91bc5f',player.root.position.x,-1.42,0,.88,.08,.45,0);
  });
  kit.star(group,'#758d50',0,1.15,-.46,.2);
  const stars = sparkles(kit,group,small,12);
  return {group,distance:7.61,animate(time,_progress,pose,age) {
    players.forEach((player,index) => {
      const speaking = pose%2 === index;
      const hop = speaking && age < .55 ? Math.sin(age/.55*Math.PI)*.27 : 0;
      player.root.position.y = -.31 + hop + wave(time,2.3,index)*.075;
      player.root.rotation.set(0,index ? -.23 : .25,(index ? -.085 : .095)+wave(time,1.85,index)*.05);
      player.arms[index].rotation.z = (index ? 1 : -1) * (.55 + hop*3);
      player.expression(speaking ? age < 1.2 ? 'talk' : 'idle' : 'curious',wave(time,2.35,index*9) > .98 ? .1 : 1);
    });
    stars(time);
  }};
}

function cook(kit:Kit,small:boolean):World {
  const group = new Group();
  const vessel = new Group();
  const shell = kit.shape(kit.keep(new CylinderGeometry(1.27,.97,1.12,small ? 30 : 46,1,true)),kit.paint('#65d0a4'),.038);
  shell.position.y = -.53;
  vessel.add(shell);
  const bottom = kit.blob(vessel,'#76dcb0',0,-1.09,0,.97,.14,.97);
  bottom.position.y = -1.04;
  const lip = kit.ring(vessel,'#244552',1.27,.053);
  lip.rotation.x = Math.PI/2;
  lip.position.y = .024;
  const inner = kit.blob(vessel,'#2d9d91',0,-.52,0,1.163,.05,1.16,0);
  inner.position.y = -.57;
  for (const side of [-1,1]) {
    const handle = kit.ring(vessel,ink,.34,.09);
    handle.position.set(side*1.29,-.25,-.015);
    handle.scale.set(1,.55,1);
    kit.blob(vessel,colors.cream,side*.213,-.535,1.14,.088,.121,.032,0);
    kit.blob(vessel,ink,side*.211,-.535,1.172,.046,.076,.018,0);
  }
  kit.tube(vessel,[[-.11,-.75,1.03],[0,-.795,1.049],[.13,-.733,1.06]],ink,.023);
  group.add(vessel);
  const lid = new Group();
  kit.blob(lid,colors.purple,0,0,0,1.35,.27,1.34);
  kit.blob(lid,'#532b77',0,.28,0,.36,.13,.26);
  kit.blob(lid,colors.lavender,0,.37,0,.25,.075,.2);
  group.add(lid);
  const dumplings = Array.from({length:7},(_,index) => {
    const angle = index * 2.39996;
    const noodle = kit.blob(group,index % 2 ? '#ffcd73' : '#fff0ad',0,0,0,.29,.18,.24,.03);
    noodle.rotation.set(.25,index,.32);
    return {noodle,x:Math.cos(angle)*.73,y:.4 + (index%3)*.19,z:Math.sin(angle)*.75};
  });
  const steam = Array.from({length:small ? 4 : 8},(_,index) => kit.blob(group,'#fff5c8',0,0,0,.19,.14,.09,0));
  return {group,distance:7.42,height:2.45,animate(time,_progress,pose,age) {
    const phase = clamp(age*3.6);
    const lift = pose ? phase : 1-phase;
    const opening = lift*lift*(3-2*lift);
    lid.position.set(-opening*.82,.1+opening*1.38,-opening*.33);
    lid.rotation.z = opening*.49;
    dumplings.forEach(({noodle,x,y,z},index) => {
      noodle.visible = opening > .19;
      noodle.position.set(x,-.35+opening*y + wave(time,2.7,index)*.09,z);
    });
    steam.forEach((puff,index) => {
      const float = (time*.46 + index*.174) % 1;
      puff.visible = opening > .64 || index === 0;
      puff.position.set(.44 + wave(index,3)*.45 + wave(time,2,index)*.08,.45 + float*1.28,-.25);
      puff.scale.setScalar(.08+Math.sin(float*Math.PI)*.12);
    });
    vessel.rotation.y = wave(time,.9)*.085;
  }};
}

function grow(kit:Kit,small:boolean):World {
  const group = new Group();
  const bean = kit.character('#dd9c68');
  group.add(bean.root);
  kit.blob(group,'#9173cf',0,-1.33,-.05,1.55,.115,.68,0);
  const inner = kit.ring(group,'#faf0ff',1.42,.027);
  inner.position.z = -.65;
  const badge = kit.star(bean.root,'#fff19f',.44,-.34,.64,.22);
  const collar = kit.blob(bean.root,'#9f68e5',0,-.64,-.05,.86,.25,.69);
  const hat = kit.blob(bean.root,colors.butter,0,.87,.04,.65,.15,.42);
  const point = kit.star(bean.root,'#fffeb5',0,1.43,.09,.33);
  const freckles = Array.from({length:8},(_,i) => kit.blob(bean.root,'#9b5851',
    wave(i,5)*.58,-.31+wave(i,7.6)*.54,.54+wave(i,1.5)*.11,.053,.04,.023,0));
  const palette = ['#df9e72','#f9ab5f','#ffb851','#ffca58','#ffd78b','#fab49c','#fba978','#ffa857','#ffe481','#ffcc4e'].map(color => new Color(color));
  const stars = sparkles(kit,group,small,19);
  return {group,distance:7.45,animate(time,_progress,pose,age) {
    const level = clamp(pose,0,9);
    const bounce = age < .45 ? Math.sin(age/.45*Math.PI) : 0;
    bean.body.color.copy(palette[level]);
    bean.root.position.y = -.29 + level*.045 + wave(time,1.85)*.06 + bounce*.2;
    bean.root.scale.set(.84+level*.045,.85+level*.04+bounce*.085,.84+level*.04);
    bean.root.rotation.y = wave(time,1.19)*.2;
    bean.root.rotation.z = .041 + wave(time,1.09)*.086;
    bean.tuft.scale.setScalar(.58 + level*.074);
    bean.expression(bounce > .26 || level === 9 ? 'happy' : level === 2 ? 'curious' : 'idle',wave(time,2.3) > .98 ? .1 : 1);
    freckles.forEach((freckle,i) => {freckle.visible = i > level && level < 4;});
    badge.visible = level >= 3;
    collar.visible = level >= 5;
    hat.visible = level >= 7;
    point.visible = level >= 8;
    inner.visible = level > 5;
    point.rotation.z = time*.61;
    stars(time);
  }};
}

function party(kit:Kit,small:boolean):World {
  const group = new Group();
  const crowd = [
    [-1.47,-.62,.26,.76,colors.pink],
    [1.46,-.59,.24,.79,colors.butter],
    [-.95,.28,-.77,.63,colors.lime],
    [1.06,.44,-.95,.62,colors.mint],
    [0,-.18,.53,1.14,colors.orange],
  ] as const;
  const potatoes = crowd.map(([x,y,z,size,color]) => {
    const character = kit.character(color);
    character.root.position.set(x,y,z);
    character.root.scale.setScalar(size);
    group.add(character.root);
    return character;
  });
  const confettiGeo = kit.keep(new BoxGeometry(.11,.19,.031));
  const confetti = Array.from({length:small ? 17 : 42},(_,index) => {
    const color = [colors.lime,colors.purple,colors.pink,colors.mint,colors.cream][index%5];
    const bit = kit.shape(confettiGeo,kit.paint(color,true),0);
    group.add(bit);
    bit.position.set(((index*71)%100)/19-2.6,0,-1.2 + (index%8)*.37);
    return bit;
  });
  const stars = sparkles(kit,group,small,24);
  return {group,distance:7.97,animate(time,progress) {
    potatoes.forEach((bean,index) => {
      const [,y,,size] = crowd[index];
      const jump = Math.max(0,wave(time,3.2,index*.92));
      bean.root.position.y = y + jump*(.27+progress*.22);
      bean.root.rotation.z = wave(time,2.6,index)*.145;
      bean.root.scale.y = size*(.94+jump*.11);
      bean.arms.forEach((arm,i) => {arm.rotation.z = (i ? -1 : 1)*(.7+jump*1.05);});
      bean.expression(jump > .36 ? 'happy' : 'curious',1);
    });
    confetti.forEach((bit,index) => {
      bit.position.y = 1.95-(time*.62 + index*.329)%3.35;
      bit.rotation.set(time*1.6+index,time*.94 + index*.74,time*.93+index);
    });
    stars(time);
  }};
}

export function mountScenes(canvas:HTMLCanvasElement,context:WebGL2RenderingContext,small:boolean) {
  const host = document.querySelector<HTMLElement>('.spud-story, .spud-welcome');
  if (!host) return () => {};
  const kit = modelKit(small);
  const builders = {universe,god,card,reply,cook,grow,party};
  const frames = Array.from(host.querySelectorAll<HTMLElement>('[data-potato-scene]')).map(element => ({
    element, name:element.dataset.potatoScene as SceneName,
    buttons:Array.from(element.querySelectorAll<HTMLElement>('[data-sprout]')),
    rect:element.getBoundingClientRect(), world:null as World|null, scene:null as Scene|null,
    pose:Number(element.dataset.pose || 0), changed:-10,
  }));
  const renderer = new WebGLRenderer({canvas,context,alpha:true});
  renderer.setClearColor(0x000000,0);
  renderer.autoClear = false;
  renderer.setPixelRatio(small ? 1 : Math.min(devicePixelRatio,1.55));
  canvas.className = 'spud-canvas';
  canvas.setAttribute('aria-hidden','true');
  host.prepend(canvas);
  const camera = new PerspectiveCamera(37,1,.1,55);
  const size = new Vector3();
  let width = 0, height = 0;
  let dirty = true;
  let marked = false;
  let running = 0;
  let disposed = false;
  const started = performance.now();
  const invalidate = () => {dirty = true;};
  const resize = new ResizeObserver(invalidate);
  resize.observe(host);
  frames.forEach(frame => resize.observe(frame.element));
  window.addEventListener('resize',invalidate,{passive:true});
  window.addEventListener('scroll',invalidate,{passive:true});

  function tick(now:number) {
    if (disposed) return;
    if (dirty) {
      if (width !== document.documentElement.clientWidth || height !== innerHeight) {
        width = document.documentElement.clientWidth;
        height = innerHeight;
        renderer.setSize(width,height,false);
      }
      frames.forEach(frame => {frame.rect = frame.element.getBoundingClientRect();});
      dirty = false;
    }
    const time = (now-started)/1000;
    renderer.setScissorTest(false);
    renderer.clear();
    renderer.setScissorTest(true);
    for (const frame of frames) {
      const {rect,element,name} = frame;
      if (rect.bottom <= 0 || rect.top >= height || rect.width < 1 || rect.height < 1 ||
          element.closest('[data-flipped="true"]')) continue;
      if (!frame.world) {
        frame.world = builders[name](kit,small,frame.buttons.length);
        frame.scene = new Scene();
        frame.scene.add(frame.world.group,new AmbientLight('#e5d7ff',1.55));
        const light = new DirectionalLight('#fff1ca',2.55);
        light.position.set(-4,6,7);
        frame.scene.add(light);
      }
      const world = frame.world;
      const pose = Number(element.dataset.pose || 0);
      if (pose !== frame.pose) {frame.pose = pose;frame.changed = time;}
      const progress = clamp((height*.85-rect.top)/(height*.95));
      world.animate(time,progress,pose,time-frame.changed);
      camera.aspect = rect.width / rect.height;
      camera.position.set(wave(progress,Math.PI)*.23,world.height ?? .14,(world.distance ?? 8)-progress*.82);
      camera.lookAt(0,(world.height ?? .14)*.11,0);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      renderer.setViewport(rect.left,height-rect.bottom,rect.width,rect.height);
      const left = Math.max(0,rect.left), bottom = Math.max(0,height-rect.bottom);
      renderer.setScissor(left,bottom,Math.max(0,Math.min(width,rect.right)-left),
        Math.max(0,Math.min(height,height-rect.top)-bottom));
      renderer.render(frame.scene!,camera);
      if (element.dataset.rendered !== 'true') element.dataset.rendered = 'true';
      world.anchors?.forEach((anchor,index) => {
        anchor.getWorldPosition(size).project(camera);
        frame.buttons[index].style.setProperty('--x',String(Math.round((size.x+1)*rect.width*.5)) + 'px');
        frame.buttons[index].style.setProperty('--y',String(Math.round((1-size.y)*rect.height*.5)) + 'px');
      });
      if (!marked) {performance.mark('potato-scene-ready');marked = true;}
    }
    running = requestAnimationFrame(tick);
  }

  function clean() {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(running);
    canvas.removeEventListener('webglcontextlost',clean);
    window.removeEventListener('resize',invalidate);
    window.removeEventListener('scroll',invalidate);
    resize.disconnect();
    for (const frame of frames) {
      delete frame.element.dataset.rendered;
      frame.buttons.forEach(button => {button.style.removeProperty('--x');button.style.removeProperty('--y');});
    }
    kit.dispose();
    renderer.dispose();
    canvas.remove();
  }
  canvas.addEventListener('webglcontextlost',clean);
  running = requestAnimationFrame(tick);
  return clean;
}
