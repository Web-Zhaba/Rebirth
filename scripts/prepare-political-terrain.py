"""Download pinned-input derivatives for the political baker, never called at runtime.
Source: existing Mapzen/AWS Terrarium z6, Natural Earth 1:10m physical rivers (public domain).
All output samples are in 1-degree chunks, 25x25 elevation and 50x50 river crossings.
"""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from urllib.request import urlopen,Request
import base64, hashlib, io, json, math, sys, struct, time, zipfile, zlib
import numpy as np
from PIL import Image,ImageDraw

ROOT=Path(__file__).resolve().parents[1]
earth=json.loads((ROOT/"src/sim/canon/earth.v1.json").read_text())
cache=Path(sys.argv[1]);cache.mkdir(parents=True,exist_ok=True)
candidate=json.loads(Path(sys.argv[2]).read_text(encoding="utf-8")) if len(sys.argv)>2 else earth["pads"]
points=[*earth["pads"].values(),*[v.get("p") if isinstance(v,dict) else v for v in candidate.values()]]
Z=6;N=2**Z*256
def merc(lng,lat):
    return ((lng+180)%360/360*N,np.clip((1-np.arcsinh(np.tan(np.radians(np.clip(lat,-85.05,85.05))))/math.pi)/2*N,0,N-1))
keys=set()
for lng,lat in points:
    dy=1.85;dx=dy/max(.08,math.cos(math.radians(abs(lat)+dy)))
    for y in range(math.floor(90-lat-dy),math.ceil(90-lat+dy)):
        for x in range(math.floor(lng+180-dx),math.ceil(lng+180+dx)):
            if 0<=y<180:keys.add(y*360+x%360)
needed=set()
for k in keys:
    x=k%360-180;y=90-k//360
    gx,gy=np.meshgrid(np.linspace(x+.001,x+.999,3),np.linspace(y-.999,y-.001,3))
    px,py=merc(gx,gy)
    for yy,xx in zip((py//256).astype(int).flat,(px//256).astype(int).flat):needed.add((xx,yy))
headers={};raws={}
def get(key,url):
    f=cache/key
    if not f.exists():
        for wait in (0,1,3):
            try:
                if wait:time.sleep(wait)
                with urlopen(Request(url,headers={"User-Agent":"Rebirth political map geographic bake"}),timeout=30) as r:data=r.read();meta=r.headers.get("x-amz-meta-x-imagery-sources","")
                f.write_bytes(data);(f.with_suffix(f.suffix+".sources")).write_text(meta);break
            except Exception:
                if wait==3:raise
    return f.read_bytes(),f.with_suffix(f.suffix+".sources").read_text() if f.with_suffix(f.suffix+".sources").exists() else ""
def tile(k):
    x,y=k;name=f"{Z}-{x}-{y}.png";raw,source=get(name,f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{x}/{y}.png")
    a=np.asarray(Image.open(io.BytesIO(raw)).convert("RGB"),np.float32)
    return k,a[:,:,0]*256+a[:,:,1]+a[:,:,2]/256-32768,hashlib.sha256(raw).hexdigest(),source
print("DEM tiles:",len(needed),"political source chunks:",len(keys),flush=True)
with ThreadPoolExecutor(12) as pool:
    for k,data,h,source in pool.map(tile,sorted(needed)):
        raws[k]=data;headers[f"{Z}/{k[0]}/{k[1]}"]=[h,source]
river_zip,_=get("ne_10m_rivers_lake_centerlines.zip","https://naturalearth.s3.amazonaws.com/10m_physical/ne_10m_rivers_lake_centerlines.zip")
# 0.02-degree political river coverage, only existing physical river network; never a constructed route.
R=50;im=Image.new("1",(360*R,180*R));draw=ImageDraw.Draw(im)
with zipfile.ZipFile(io.BytesIO(river_zip)) as z:
    name=next(p for p in z.namelist() if p.endswith(".shp"));buf=z.read(name)
    start=100
    while start<len(buf):
        off=start+8;start=off+2*struct.unpack_from(">i",buf,start+4)[0]
        if struct.unpack_from("<i",buf,off)[0]!=3:continue
        parts,num=struct.unpack_from("<ii",buf,off+36);starts=[*struct.unpack_from("<"+"i"*parts,buf,off+44),num];data=off+44+4*parts
        for a,b in zip(starts,starts[1:]):
            pts=[(math.floor((x+180)*R),math.floor((90-y)*R)) for x,y in struct.iter_unpack("<dd",buf[data+a*16:data+b*16])]
            for i in range(len(pts)-1):
                if abs(pts[i][0]-pts[i+1][0])<180*R:draw.line([pts[i],pts[i+1]],fill=1)
def enc(data):return base64.b64encode(zlib.compress(data,9)).decode("ascii")
out=[]
for k in sorted(keys):
    x=k%360-180;y=90-k//360
    E=25;lng=x+(np.arange(E)+.5)/E;lat=y-(np.arange(E)+.5)/E
    px,py=merc(*np.meshgrid(lng,lat));px=px.astype(int);py=py.astype(int)
    a=np.zeros((E,E),np.int16)
    for j in range(E):
        for i in range(E):a[j,i]=np.clip(round(raws[(px[j,i]//256,py[j,i]//256)][py[j,i]%256,px[j,i]%256]/10),-1000,1000)
    river=np.asarray(im.crop((k%360*R,k//360*R,(k%360+1)*R,(k//360+1)*R)),np.uint8)
    out.append([k,enc(a.astype("<i2").tobytes()),enc(np.packbits(river.flat).tobytes())])
payload={"demZoom":Z,"elevationPixels":25,"riverPixels":50,"earthHash":earth["hash"],"demSources":headers,"riverSha256":hashlib.sha256(river_zip).hexdigest(),"chunks":out}
payload["hash"]=hashlib.sha256(json.dumps(payload,sort_keys=True,separators=(",",":")).encode()).hexdigest()
dest=ROOT/"data/political-terrain.v3.json";dest.write_text(json.dumps(payload,separators=(",",":"))+"\n",encoding="utf-8");print(dest,payload["hash"],dest.stat().st_size)
