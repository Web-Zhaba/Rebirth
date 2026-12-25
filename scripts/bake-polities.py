"""Reproducible, offline 0.01° political tiles from the pinned Earth coast/biome/city data.
No modern borders, no remote fetch, no new geographic input. Run with NumPy and Pillow.
The base land mask stays 0.05°; precise terrain survey still decides founding/buildability.
"""
from pathlib import Path
import base64, hashlib, json, math, struct
import numpy as np
from PIL import Image, ImageDraw

ROOT=Path(__file__).resolve().parents[1]
CANON=ROOT/"src/sim/canon"
earth=json.loads((CANON/"earth.v1.json").read_text(encoding="utf-8"))
factions=json.loads((CANON/"factions.v1.json").read_text(encoding="utf-8"))
biomefile=ROOT/"src/world/biomes.png"
assert hashlib.sha256(biomefile.read_bytes()).hexdigest()==earth["biomeSha256"]
bio=np.asarray(Image.open(biomefile).convert("L"))
def unpack(key,dtype):return np.frombuffer(base64.b64decode(earth[key]),dtype=dtype)
fine=earth["fine"];w,h=360*fine,180*fine
land=np.zeros((h,w),np.bool_)
edges=unpack("fineEdges","<u2");offsets=unpack("fineOffsets","<u4")
for y in range(h):
    for a,b in zip(edges[offsets[y]:offsets[y+1]:2],edges[offsets[y]+1:offsets[y+1]:2]):land[y,a:b]=1
# Legacy geographic restrictions are physical gameplay constraints, not faction boundaries.
coarse=earth["coarse"];old=np.zeros((180*coarse,360*coarse),np.uint8)
runs=base64.b64decode(earth["coarseRuns"]);rows=unpack("coarseOffsets","<u4")
for y in range(len(old)):
    a=0
    for i in range(rows[y],rows[y+1]):
        b,v=struct.unpack_from("<HB",runs,i*3);old[y,a:b]=v;a=b

# Sub-km/1.1-km tiles; local territory depends on population centre tier, not a continental polygon.
P=100;W,H=360*P,180*P
tiles={}
rad=math.pi/180
# Existing difficult-climate towns have small intentional enclaves. No automatic claim of surrounding
# Siberian taiga, tundra, desert, alpine grassland, dense rainforest or flooded forest.
harsh=(1,6,9,10,12,14,17,18)
def tile(tx,ty):
    key=ty*360+tx
    if key not in tiles: tiles[key]=(np.zeros((P,P),np.uint8),np.full((P,P),np.inf,np.float32))
    return tiles[key]
for f in sorted(factions,key=lambda f:f["number"]):
    for i in range(3):
        lng,lat=earth["pads"][f'{f["key"]}.{i+1:02d}']
        radius=(145,94,78)[i] if f["capitalEra"]==3 else (112,82,66)[i]
        maxr=radius*1.30
        rx=math.ceil(maxr/111/math.cos(lat*rad)*P)+4;ry=math.ceil(maxr/111*P)+4
        cx=int((lng+180)*P)%W;cy=int((90-lat)*P)
        x=np.arange(cx-rx,cx+rx+1);y=np.arange(max(0,cy-ry),min(H,cy+ry+1))
        xx=((x+.5)/P-180)[None,:];yy=(90-(y+.5)/P)[:,None]
        dx=(xx-lng)*111.195*np.cos((yy+lat)*rad/2);dy=(yy-lat)*111.195
        distance=np.hypot(dx,dy);angle=np.arctan2(dy,dx)
        phase=f["number"]*1.618+i*.91
        reach=radius*(1+.12*np.sin(3*angle+phase)+.055*np.cos(5*angle-phase)+.06*np.sin(2*angle+2*phase))
        base=land[y[:,None]//(P//fine),(x[None,:]%W)//(P//fine)]
        hab=old[y[:,None]//(P//coarse),(x[None,:]%W)//(P//coarse)]>1
        climate=bio[np.minimum(bio.shape[0]-1,(y[:,None]+.5)*bio.shape[0]//H).astype(int),((x[None,:]%W+.5)*bio.shape[1]//W).astype(int)]
        siberia=(xx>=60)&(xx<180)&(yy>=55)
        difficult=np.isin(climate,harsh)|siberia|(abs(yy)>=66)
        # 12 km existing-town enclave in harsh biomes; do not generate new cities in them.
        allowed=base&hab&(distance<reach)&(~difficult|(distance<12))
        # Clip to the actual land-connected catchment centered on the city; no water bridges/islands claimed.
        im=Image.fromarray(allowed.astype(np.uint8)).copy();anchor=(rx,cy-y[0]);assert allowed[anchor[1],anchor[0]]
        ImageDraw.floodfill(im,anchor,2)
        mask=np.asarray(im)==2
        score=distance/reach
        # The nearest relative catchment wins, with a tiny disputed band where actual catchments meet.
        for tx0 in range(int(x[0]//P),int(x[-1]//P)+1):
            xx0=max(tx0*P,x[0]);xx1=min((tx0+1)*P,x[-1]+1)
            for ty in range(int(y[0]//P),int(y[-1]//P)+1):
                yy0=max(ty*P,y[0]);yy1=min((ty+1)*P,y[-1]+1)
                src=np.s_[yy0-y[0]:yy1-y[0],xx0-x[0]:xx1-x[0]]
                valid=mask[src];d=score[src]
                if not valid.any():continue
                out,best=tile(tx0%360,ty);dst=np.s_[yy0-ty*P:yy1-ty*P,xx0-tx0*P:xx1-tx0*P]
                col=out[dst];cost=best[dst];owner=col&31
                dispute=valid&(owner!=0)&(owner!=f["number"])&(abs(cost-d)<.035)
                win=valid&(d<cost);col[win]=f["number"];cost[win]=d[win];col[dispute]|=32

def enc(data):return base64.b64encode(data).decode("ascii")
payload=[]
for k,(t,_) in sorted(tiles.items()):
    a=t.ravel();starts=np.r_[0,np.flatnonzero(a[1:]!=a[:-1])+1,len(a)]
    packed=b"".join(struct.pack("<HB",int(b-a0),int(a[a0])) for a0,b in zip(starts,starts[1:]))
    payload.append([k,enc(packed)])
out={"version":2,"tilePixels":P,"earthHash":earth["hash"],"tiles":payload}
out["hash"]=hashlib.sha256(json.dumps(out,separators=(",",":"),sort_keys=True).encode()).hexdigest()
dest=CANON/"polities.v2.json";dest.write_text(json.dumps(out,separators=(",",":"))+"\n",encoding="utf-8")
# Approximate geodesic areas by latitude-weighted rows, for quantitative before/after release checks.
area=lambda lat:(111.195/P)**2*np.cos(lat*rad)
new_km2=0
for k,(t,_) in tiles.items():
    yy=k//360*P+np.arange(P)+.5
    new_km2+=np.sum((t&31)>0,axis=1)@area(90-yy/P)
# Count true fine land, not whole 0.5° tiles.
old_area=np.sum(land&(old.repeat(fine//coarse,0).repeat(fine//coarse,1)&31>2),axis=1)@((111.195/fine)**2*np.cos((90-(np.arange(h)+.5)/fine)*rad))
print("tiles",len(payload),"bytes",dest.stat().st_size,"hash",out["hash"])
print("Old square km",round(old_area),"new square km",round(new_km2),"reduction",round(100*(1-new_km2/old_area),1),"%")
