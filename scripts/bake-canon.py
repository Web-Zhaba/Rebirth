"""Offline: python scripts/bake-canon.py PATH_TO_NE_ZIPS. Needs Pillow + NumPy.
Two public-domain Natural Earth 1:50m physical archives, never country borders.
RESOLVE biome class indices come from the existing frozen Rebirth raster (CC BY 4.0).
Output is the shipping artifact. A changed input is a different canon, not a live update.
"""
from pathlib import Path
import base64, hashlib, io, json, math, struct, sys, zipfile
import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "src/sim/canon/earth.v1.json"
factions = json.loads((OUT.parent / "factions.v1.json").read_text(encoding="utf-8"))
S = 20  # 0.05 degrees per fine mask pixel, not proof a building lot is dry
W,H = 360*S,180*S
image = Image.new("1",(W,H)); draw = ImageDraw.Draw(image)
checksums = {"land":"0b8e670cf80dce9cbebe2a193bc44ba5602758c22e1fa603980553646d7ff162",
             "lakes":"f28d42c286d96b57a17aac2cbeb432f8c65532c20063495711fbc64e24666df3"}
def layer(name):
    archive = Path(sys.argv[1]) / ("ne_50m_"+name+".zip")
    assert hashlib.sha256(archive.read_bytes()).hexdigest()==checksums[name]
    with zipfile.ZipFile(archive) as z:
        buf = z.read(archive.stem+".shp")
    start = 100
    while start < len(buf):
        off = start+8; start=off+2*struct.unpack_from(">i",buf,start+4)[0]
        if struct.unpack_from("<i",buf,off)[0]!=5: continue
        parts,num=struct.unpack_from("<ii",buf,off+36)
        starts=[*struct.unpack_from("<"+"i"*parts,buf,off+44),num]
        data=off+44+4*parts
        rings=[]
        for a,b in zip(starts,starts[1:]):
            ring=list(struct.iter_unpack("<dd",buf[data+a*16:data+b*16]))
            # Shapefile exteriors clockwise, holes anti-clockwise.
            area=sum((x1-x0)*(y1+y0) for (x0,y0),(x1,y1) in zip(ring,ring[1:]))
            pts=[(math.floor((x+180)*S),math.floor((90-y)*S)) for x,y in ring]
            rings.append((area,pts))
        for area,pts in sorted(rings,key=lambda r:-abs(r[0])):
            draw.polygon(pts, fill=int((area>0)==(name=="land")))
layer("land");layer("lakes")
land=np.asarray(image,dtype=np.bool_)
biomefile=ROOT/"src/world/biomes.png"
bio=np.asarray(Image.open(biomefile).convert("L"))
def biome(x,y):
    return int(bio[min(bio.shape[0]-1,int((90-y)/180*bio.shape[0])),int((x+180)/360*bio.shape[1])%bio.shape[1]])
def dry(x,y):
    return bool(land[min(H-1,max(0,int((90-y)*S))),int((x+180)*S)%W])
def nearDry(x,y):
    def safe(a,b): return all(dry(a+dx/S,b+dy/S) for dx,dy in [(0,0),(-1,0),(1,0),(0,1),(0,-1)])
    if safe(x,y): return [x,y]
    opts=[]
    for j in range(-24,25):
        for i in range(-24,25):
            a=round((math.floor((x+180)*S)+i+.5)/S-180,4)
            b=round(90-(math.floor((90-y)*S)+j+.5)/S,4)
            if safe(a,b): opts.append(((a-x)**2*math.cos(math.radians(y))**2+(b-y)**2,b,a))
    if not opts: raise ValueError(f"No dry pad near {x},{y}")
    _,b,a=min(opts); return [a,b]
pads={}
for f in factions:
    for i,n in enumerate(f["nodes"]): pads[f"{f['key']}.{i+1:02d}"]=nearDry(*n["anchor"])

# Authored access exclusions (not blanketed over all deserts, mountains, or forests).
cores=[(9,24,12,4), (86,32.1,7,2.4), (133,-24.5,7,4.2), (-65,-6,6.8,3.8)]
def blocked(x,y):
    return abs(y)>=70 or biome(x,y) in (10,14) or any(((x-a)/w)**2+((y-b)/h)**2<1+.16*math.sin(math.radians(13*x+8*y))+.09*math.cos(math.radians(21*y-7*x)) for a,b,w,h in cores)
def dist(x,y,a,b):
    # Chord distance squared; monotone in great-circle distance, even at dateline.
    r=math.pi/180
    return (math.sin((y-b)*r/2)**2+math.cos(y*r)*math.cos(b*r)*math.sin((x-a)*r/2)**2)
def envelope(x,y,ring):
    inside=False
    for (a,b),(c,d) in zip(ring,[*ring[1:],ring[0]]):
        if (b>y)!=(d>y) and x<(c-a)*(y-b)/(d-b)+a: inside=not inside
    return inside
polys={f["key"]:[(min(a for a,b in ring),min(b for a,b in ring),max(a for a,b in ring),max(b for a,b in ring),ring) for ring in f["envelopes"]] for f in factions}
def sphere(x,y):
    if blocked(x,y): return 1
    choices=[]
    for f in factions:
        if not any(w<=x<=e and s<=y<=n and envelope(x,y,ring) for w,s,e,n,ring in polys[f["key"]]): continue
        cost=min(dist(x,y,*pads[f"{f['key']}.{i:02d}"]) for i in (1,2,3))
        choices.append((cost,f["key"],f["number"]))
    if not choices: return 2 # habitable neutral charter
    choices.sort()
    a=choices[0]; contested=False
    if len(choices)>1:
        b=choices[1]
        contested=tuple(sorted((a[2],b[2]))) in ((4,10),(10,11)) and b[0]-a[0]<0.013
    return (2+a[2])+(32 if contested else 0)
# 0.5 degree influence and conservative coarse land preview; actual validation also reads the fine mask.
P=2; cols,rows=360*P,180*P
small=land.reshape(rows,S//P,cols,S//P).any(axis=(1,3))
cells=np.zeros((rows,cols),dtype=np.uint8)
for y,x in zip(*np.nonzero(small)):
    cells[y,x]=sphere(-180+(x+.5)/P,90-(y+.5)/P)
def cxy(p):
    x,y=p;return (int((x+180)*P)%cols,int((90-y)*P))
for f in factions:
    for i in (1,2,3):
        x,y=cxy(pads[f"{f['key']}.{i:02d}"])
        cells[y,x]=2+f["number"]
# Optional fixed independent set, never derived from player origin / date.
candidates={}
for f in factions:
    x,y=pads[f["key"]+".01"]
    for k in range(24):
        ang=math.radians((97*f["number"]+15*k)%360)
        a,b=nearDry(round(x+.43*math.cos(ang)/math.cos(math.radians(y)),4),round(y+.43*math.sin(ang),4))
        ix,iy=cxy((a,b))
        if (cells[iy,ix]&31)==2+f["number"] and min(dist(a,b,*p) for p in pads.values())>(12/12742)**2:
            candidates[f["key"]]=[a,b];break
    else: raise ValueError("No independent pad for "+f["key"])

def enc(data):return base64.b64encode(data).decode("ascii")
# Per-row toggled x-coordinates in unsigned little-endian 16 bit. No 26-MiB runtime bitmap.
rowdata=bytearray(); offsets=[0]
for row in land:
    idx=np.flatnonzero(np.diff(np.r_[False,row,False])).astype("<u2")
    rowdata.extend(idx.tobytes());offsets.append(len(rowdata)//2)
# Three-byte palette runs of each coarse row: end-exclusive x, value.
runs=bytearray();lookup=[0]
for row in cells:
    starts=np.r_[0,np.flatnonzero(row[:-1]!=row[1:])+1,cols]
    for a,b in zip(starts,starts[1:]): runs.extend(struct.pack("<HB",b,row[a]))
    lookup.append(len(runs)//3)
result={"version":"rebirth_earth_v1","fine":S,"coarse":P,"sources":checksums,
        "biomeSha256":hashlib.sha256(biomefile.read_bytes()).hexdigest(),
        "pads":pads,"independent":candidates,"fineOffsets":enc(np.array(offsets,dtype="<u4").tobytes()),
        "fineEdges":enc(rowdata),"coarseOffsets":enc(np.array(lookup,dtype="<u4").tobytes()),"coarseRuns":enc(runs)}
result["hash"]=hashlib.sha256(json.dumps(result,sort_keys=True,separators=(",",":")).encode()+
                              (OUT.parent/"factions.v1.json").read_text(encoding="utf8").replace("\r\n","\n").encode()).hexdigest()
OUT.write_bytes((json.dumps(result,separators=(",",":"))+"\n").encode())
print(OUT.name,OUT.stat().st_size,"bytes; hash",result["hash"])
for f in factions:
    for i,n in enumerate(f["nodes"]):
        k=f"{f['key']}.{i+1:02d}"
        if n["anchor"]!=pads[k]: print(k,n["anchor"],"->",pads[k])
