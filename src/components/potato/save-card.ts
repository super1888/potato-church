type Card = {subject:string; statement:string; back:string; flipped:boolean; en:boolean; painted?:boolean};

export async function saveCard({subject,statement,back,flipped,en,painted}:Card) {
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1350;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No image canvas');
  ctx.fillStyle = painted ? '#ebd9b5' : flipped ? '#e1fb8f' : '#ffdb68';
  ctx.fillRect(0,0,1080,1350);
  if (painted) {
    const stock = new Image();
    stock.src = '/art/prologue/story/paper.webp';
    await stock.decode();
    ctx.drawImage(stock,0,0,1080,1350);
  } else {
    ctx.beginPath();
    ctx.roundRect(27,27,1026,1296,65);
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#251747';
    ctx.stroke();
  }
  ctx.fillStyle = painted ? '#392419' : '#251747';
  ctx.textAlign = 'center';
  const typeface = painted ? 'Georgia, "Songti SC", serif' : 'system-ui, sans-serif';
  ctx.font = '800 31px ' + typeface;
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

  ctx.font = '850 68px ' + typeface;
  lines(subject,230,920,84,4);
  const image = new Image();
  image.src = painted ? '/art/prologue/story/pip-mark.webp' : '/art/potato/card.webp';
  await image.decode();
  if (painted) ctx.drawImage(image,349,629,382,292);
  else ctx.drawImage(image,165,520,750,606);
  ctx.font = '850 59px ' + typeface;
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
