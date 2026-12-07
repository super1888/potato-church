type Card = {subject:string; statement:string; back:string; flipped:boolean; en:boolean};

export async function saveCard({subject,statement,back,flipped,en}:Card) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No image canvas');
  ctx.fillStyle = flipped ? '#e1fb8f' : '#ffdb68';
  ctx.fillRect(0,0,1080,1350);
  ctx.fillStyle = '#251747';
  ctx.beginPath();
  ctx.roundRect(27,27,1026,1296,65);
  ctx.lineWidth = 7;
  ctx.strokeStyle = '#251747';
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.font = '800 31px system-ui, sans-serif';
  ctx.fillText(en ? 'POTATO CHURCH  ·  POTATO THEORY' : '土豆神教  ·  土豆歪理',540,120,930);

  function lines(value:string,y:number,maxWidth:number,lineHeight:number,maxLines:number) {
    const pieces = new Intl.Segmenter(en ? 'en' : 'zh',{granularity:'grapheme'}).segment(value);
    const output:string[] = [];
    let line = '';
    for (const {segment} of pieces) {
      if (ctx!.measureText(line + segment).width > maxWidth && line) {output.push(line);line = '';}
      line += segment;
    }
    if (line) output.push(line);
    if (output.length > maxLines) {
      const last = output.slice(maxLines - 1).join('');
      output.splice(maxLines - 1,output.length,last);
    }
    output.forEach((part,index) => ctx!.fillText(part,540,y + index * lineHeight,maxWidth));
  }

  ctx.font = '850 68px system-ui, sans-serif';
  lines(subject,230,920,84,4);
  const image = new Image();
  image.src = '/art/potato/card.webp';
  await image.decode();
  ctx.drawImage(image,165,520,750,606);
  ctx.font = '850 59px system-ui, sans-serif';
  lines(flipped ? back : statement,1170,930,70,2);

  const png = await new Promise<Blob>((resolve,reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode PNG')),'image/png');
  });
  const url = URL.createObjectURL(png);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'potato-theory.png';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url),4000);
}
