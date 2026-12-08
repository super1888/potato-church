const expressions = [
  ['rotate(-5deg)','rotate(1.5deg)'],
  ['scaleY(.89)','translateY(-2.2%) scaleY(1.03)'],
  ['rotate(5deg)','rotate(-2.5deg)'],
];

export function reactOnStage(stage:Element|null|undefined,index:number,delay=0) {
  if (stage?.getAttribute('data-prologue-motion') !== 'moving') return;
  const actor = stage.querySelector<HTMLElement>('[data-prologue-actor="' + index + '"]');
  actor?.getAnimations().forEach(animation => animation.cancel());
  actor?.animate([
    {transform:'none'},
    {transform:expressions[index][0],offset:.34},
    {transform:expressions[index][1],offset:.60},
    {transform:'none'},
  ],{delay,duration:490,easing:'ease-in-out'});
}

export function nodOnStage(stage:Element|null|undefined) {
  if (stage?.getAttribute('data-prologue-motion') !== 'moving') return;
  const god = stage.querySelector<HTMLElement>('[data-prologue-nod]');
  god?.getAnimations().forEach(animation => animation.cancel());
  god?.animate([
    {transform:'none'},
    {transform:'translate(-.35%, 1.3%) rotate(-2.3deg)',offset:.62},
    {transform:'none'},
  ],{duration:660,easing:'ease-in-out'});
}
