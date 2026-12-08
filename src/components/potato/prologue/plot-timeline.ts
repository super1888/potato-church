const clamp = (x:number) => Math.max(0,Math.min(1,x));
const mix = (a:number,b:number,t:number) => a + (b - a)*t;

function ease(distance:number,start:number,end:number) {
  const t = clamp((distance - start) / (end - start));
  return t*t*(3 - 2*t);
}

export function createPlotTimeline(root:HTMLElement) {
  const ground = root.querySelector<HTMLElement>('#ground')!;
  const writing = root.querySelector<HTMLElement>('#catch')!;
  const reply = root.querySelector<HTMLElement>('#reply')!;
  const kitchen = root.querySelector<HTMLElement>('#kitchen')!;
  const growth = root.querySelector<HTMLElement>('#growth')!;
  const circle = root.querySelector<HTMLElement>('#circle')!;
  let lastKeys:string[] = [];

  function openingLength(viewport:number) {
    return Math.max(1,ground.offsetTop + ground.offsetHeight - viewport);
  }

  function paint(distance:number,viewport:number) {
    const catchAt = writing.offsetTop;
    const replyAt = reply.offsetTop;
    const kitchenAt = kitchen.offsetTop;
    const growAt = growth.offsetTop;
    const circleAt = circle.offsetTop;
    const release = catchAt - .94*viewport;
    const passAt = replyAt - viewport;
    const catching = ease(distance,release,catchAt);
    const holding = ease(distance,catchAt - viewport*.049,catchAt);
    const passing = ease(distance,passAt,replyAt - viewport*.12);
    const kitchenEnter = ease(distance,kitchenAt - viewport*.96,kitchenAt - viewport*.62);
    const kitchenExit = ease(distance,growAt - viewport*.84,growAt - viewport*.21);
    const stumble = ease(distance,kitchenAt - viewport*.72,kitchenAt - viewport*.13);
    const pip = ease(distance,growAt - viewport*.78,growAt + viewport*.11);
    const gather = ease(distance,circleAt - viewport*.99,circleAt - viewport*.58);
    const sky = ease(distance,circleAt - viewport*.6,circleAt);
    const showSeed = ease(sky,.76,.985);
    const exit = (next:number) => 1 - ease(distance,next - viewport,next - viewport*.83);
    const kitchenFocus = kitchenEnter*(1 - kitchenExit);
    const gardenFocus = pip*(1 - gather);
    const framing = {
      scale:1 + .09*kitchenFocus + .082*gardenFocus + .20*gather*(1 - sky),
      x:-3.9*kitchenFocus + 1.5*gardenFocus,
      y:-2.6*kitchenFocus - 1.7*gardenFocus,
    };
    const handoff = distance >= passAt;
    const flip = handoff ? passing : catching;
    const arch = Math.sin(Math.PI*flip);

    const css = {
      '--question-exit': String(1 - ease(distance,release,release + viewport*.32)),
      '--hand-lift': String(Math.sin(Math.PI*catching)),
      '--paper-travel': String(flip),
      '--paper-arc': (handoff ? -46 : -101)*arch + 'px',
      '--paper-roll': (handoff ? mix(0,8,flip) - 18*arch : mix(-26,0,flip) + 24*arch) + 'deg',
      '--paper-turn': (handoff ? 62*arch : mix(-73,0,flip) + 36*arch) + 'deg',
      '--paper-scale': String(handoff ? mix(1,.19,flip) : mix(.08,1,flip)),
      '--paper-opacity': String(handoff
        ? ease(distance,passAt,passAt + viewport*.09)*(1 - kitchenEnter)
        : ease(catching,0,.16)*(1 - holding)),
      '--paper-print': handoff ? '1' : '0',
      '--throw-line': String(ease(catching,.045,.27)*(1 - ease(catching,.65,.925))),
      '--editor-opacity': String(holding*exit(replyAt)),
      '--reply-opacity': String(ease(distance,replyAt - viewport*.14,replyAt)*exit(kitchenAt)),
      '--kitchen-opacity': String(ease(distance,kitchenAt - viewport*.14,kitchenAt)*exit(growAt)),
      '--growth-opacity': String(ease(distance,growAt - viewport*.14,growAt)*exit(circleAt)),
      '--fry-step': String(passing*(1 - kitchenEnter)),
      '--kitchen-alpha': String(kitchenFocus),
      '--pot-x': (1 - kitchenEnter)*70 + '%',
      '--mash-x': mix(-307,3,stumble) + '%',
      '--mash-y': (mix(101,58,stumble) - 179*Math.sin(stumble*Math.PI)) + '%',
      '--mash-tilt': mix(-17,91,stumble) + 'deg',
      '--mash-alpha': String(ease(stumble,0,.16)*(1 - ease(stumble,.80,1))),
      '--lid-shock': String(Math.sin(Math.PI*ease(stumble,.58,1))**2),
      '--garden-replace': String(pip),
      '--garden-alpha': String(pip*(1 - ease(sky,.07,.86))),
      '--gather-line': String(ease(gather,.38,.89)*(1 - ease(sky,.07,.39))),
      '--gather': String(gather),
      '--seed-alpha': String(showSeed),
      '--prop-scale': String(framing.scale),
      '--prop-x': framing.x + '%',
      '--prop-y': framing.y + '%',
    };
    for (const [name,value] of Object.entries(css)) root.style.setProperty(name,value);
    lastKeys = Object.keys(css);
    root.dataset.paperJourney = handoff ? 'passing' : 'catching';
    root.dataset.prologueChapter = distance >= circleAt - viewport*.6 ? 'return'
      : distance >= growAt - viewport*.35 ? 'growth'
      : distance >= kitchenAt - viewport*.4 ? 'kitchen'
      : distance >= replyAt - viewport*.38 ? 'reply'
      : distance >= catchAt - viewport*.07 ? 'catch'
      : distance >= release ? 'throw' : 'opening';
    return {sky,framing};
  }

  function dispose() {
    lastKeys.forEach(name => root.style.removeProperty(name));
    delete root.dataset.paperJourney;
    delete root.dataset.prologueChapter;
  }

  return {openingLength,paint,dispose};
}
