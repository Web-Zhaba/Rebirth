"""Offline: python bake-swiss-region.py COG-directory Terrarium-11-1067-728.png output-directory.
Requires numpy, Pillow with libtiff, pyproj with EPSG:5431. Never downloads data.
Copyright swisstopo (2024); existing fallback: EU-DEM / Copernicus, Mapzen Terrain Tiles.
"""
from pathlib import Path
import base64, hashlib, json, math, sys
if not __debug__: raise RuntimeError("Run without -O: input validations must stay enabled.")
import numpy as np
from PIL import Image
from pyproj import Transformer
cogs,dem,out=map(Path,sys.argv[1:]); out.mkdir(parents=True,exist_ok=True)
manifest=json.loads((Path(__file__).parent/'swiss-relief-sources.json').read_text(encoding="utf-8-sig"))
sha=lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
if sha(dem)!=manifest['baseSha256']: raise ValueError('wrong base DEM')
a=np.array(Image.open(dem).convert('RGB')).astype('f8')
base=a[:,:,0]*256+a[:,:,1]+a[:,:,2]/256-32768
high=np.empty((1000,1500),'f4')
for row in manifest['tiles']:
 f=cogs/row['file'];assert sha(f)==row['sha256'], f
 im=Image.open(f);arr=np.array(im,dtype='f4')
 keys=im.tag_v2[34735];crs={keys[i]:keys[i+3] for i in range(4,len(keys),4) if keys[i+1]==0};assert crs[3072]==2056 and row["url"].endswith("_2_2056_5728.tif")  # TIFF stores only the horizontal CRS; the official versioned asset identifies LN02.
 assert im.size==(500,500) and tuple(im.tag_v2[33550])==(2.,2.,0.) and tuple(im.tag_v2[33922][3:5])==(1000*row['x'],1000*(row['y']+1))
 assert np.all(np.isfinite(arr)) and not np.any(arr==float(im.tag_v2[42113]))
 i=(row['x']-2616)*500;j=(1092-row['y'])*500;high[j:j+500,i:i+500]=arr
def bil(a,x,y):
 x=np.clip(x,0,a.shape[1]-1.000001); y=np.clip(y,0,a.shape[0]-1.000001);i=np.floor(x).astype('i4');j=np.floor(y).astype('i4')
 f=x-i;g=y-j;return ((1-f)*a[j,i]+f*a[j,i+1])*(1-g)+((1-f)*a[j+1,i]+f*a[j+1,i+1])*g
proj=Transformer.from_crs(4326,2056,always_xy=True);vert=Transformer.from_pipeline('urn:ogc:def:coordinateOperation:EPSG::5431')
# Include a one-lattice-step halo, in order to furnish identical texels on both sides of each interior page.
u,v=np.meshgrid(np.arange(-1,258)/128+8540,np.arange(-1,258)/128+5829)
ll=lambda x,y:(x/16384*360-180,np.rad2deg(np.arctan(np.sinh(math.pi*(1-2*y/16384)))))
lon,lat=ll(u,v);east,north=proj.transform(lon,lat)
z0=bil(base,(u/8-1067)*256-.5,(v/8-728)*256-.5)
z1=np.zeros_like(z0)
# Subpixel quadrature averages the measured surface over the output sampling footprint (no peak boost).
for dx in [-.375,-.125,.125,.375]:
 for dy in [-.375,-.125,.125,.375]:
  lo,la=ll(u+dx/128,v+dy/128);e,n=proj.transform(lo,la);z1+=bil(high,(e-2616001)/2,(1092999-n)/2)/16
_,_,correction=vert.transform(lon,lat,np.zeros_like(z1))
z1=z1+correction
edge=np.minimum.reduce([east-2616000,2619000-east,north-1091000,1093000-north,(u-8540)*1680,(8542-u)*1680,(v-5829)*1680,(5831-v)*1680])
t=np.clip((edge-35)/500,0,1);w=t*t*(3-2*t)
z=(1-w)*z0+w*z1
assert np.max(z)<=np.max(high)+1 and np.all(z>0) and np.all(z<6553.5)
quant=np.rint(z*10).astype('<u2');raw=quant.tobytes();enc=base64.b64encode(raw).decode('ascii')
(out/'swissPayload.ts').write_text('// Generated offline by scripts/bake-swiss-region.py. Copyright swisstopo; EU-DEM / Copernicus.\nexport default "'+enc+'";\n',encoding='utf-8')
info={'source':'Copyright swisstopo / EU-DEM Copernicus','horizontal':'EPSG:2056 via PROJ','vertical':'EPSG:5431 LN02 → EVRF2000','verticalDeltaRange':list(map(float,[correction.min(),correction.max()])), 'transformAccuracyMetres':vert.accuracy,'grid':'z16 x 32 node lattice (13.3 m at the site)','shape':list(z.shape),'peak':float(np.max(quant)/10),'min':float(np.min(quant)/10),'bytes':len(raw),'baseSha256':sha(dem),'payloadSha256':hashlib.sha256(raw).hexdigest(),'maxQuantisationMetres':float(np.max(abs(quant/10-z))),'blendCollarMetres':500}
(out/'swissBake.json').write_text(json.dumps(info,indent=2,ensure_ascii=False)+'\n',encoding='utf-8');print(info)
