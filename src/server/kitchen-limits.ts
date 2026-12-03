export function kitchenLimit(name:string,fallback:number) {
  const raw=process.env[name];
  if(raw===undefined) return fallback;
  const value=Number(raw);
  if(!/^\d+$/.test(raw)||!Number.isInteger(value)||value<1||value>2_147_483_647) throw new Error('Invalid '+name);
  return value;
}
