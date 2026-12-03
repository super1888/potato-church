import sharp from 'sharp';

export function photoWithLocation() {
  return sharp({create:{width:240,height:160,channels:3,background:'#c12818'}})
    .withMetadata({orientation:6}).withExifMerge({
      IFD0:{Make:'Sample camera make',Model:'S6 lab unit'},IFD2:{DateTimeOriginal:'2026:12:03 08:00:00'},
      IFD3:{GPSLatitudeRef:'N',GPSLatitude:'31/1 12/1 0/1',GPSLongitudeRef:'E',GPSLongitude:'121/1 29/1 0/1'},
    }).jpeg().toBuffer();
}
