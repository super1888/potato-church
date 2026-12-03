// Standalone process. Only allowlisted raster decoders see the submitted bytes.
const sharp = require('sharp');

function rasterFormat(bytes) {
  if (bytes.length >= 8 && bytes.readBigUInt64BE(0) === 0x89504e470d0a1a0an) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP') return 'webp';
  return null;
}

async function main() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const original = Buffer.concat(chunks);
  const format = rasterFormat(original);
  if (!format) {process.exitCode=2;return;}

  try {
    const image = sharp(original,{limitInputPixels:20_000_000,failOn:'warning',sequentialRead:true});
    const meta = await image.metadata();
    if (meta.format!==format || (meta.pages??1)!==1) {process.exitCode=2;return;}
    if (!meta.width || !meta.height || meta.width>8192 || meta.height>8192) {process.exitCode=3;return;}
    const {data,info} = await image.autoOrient().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true})
      .flatten({background:'#fffdf7'}).toColourspace('srgb').jpeg({quality:86}).toBuffer({resolveWithObject:true});
    const dimensions=Buffer.alloc(8);
    dimensions.writeUInt32BE(info.width,0);
    dimensions.writeUInt32BE(info.height,4);
    process.stdout.write(dimensions);
    process.stdout.write(data);
  } catch(error) {
    process.exitCode=error instanceof Error && /pixel limit/i.test(error.message)?3:4;
  }
}

main().catch(()=>{process.exitCode=4;});
