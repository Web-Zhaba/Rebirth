"""Offline v3 political provinces. Requires NumPy and Pillow. No modern boundaries.
Inputs: pinned physical land mask, biome raster, city pads, and sampled real DEM/rivers from
prepare-political-terrain.py. Lowest travel-cost reachable land, not Euclidean discs.
Produces both current and legacy-layout political tiles so old saves keep their actual towns.
"""
from pathlib import Path
import base64, hashlib, heapq, json, math, struct, sys, zlib
import numpy as np
from PIL import Image,ImageFilter,ImageDraw
ROOT=Path(__file__).resolve().parents[1];CANON=ROOT/"src/sim/canon"
earth=json.loads((CANON/"earth.v1.json").read_text(encoding="utf-8"))
factions=json.loads((CANON/"factions.v1.json").read_text(encoding="utf-8"))
biomefile=ROOT/"src/world/biomes.png"
assert hashlib.sha256(biomefile.read_bytes()).hexdigest()==earth["biomeSha256"]
bio=np.asarray(Image.open(biomefile).convert("L"))
terrain=json.loads((ROOT/"data/political-terrain.v3.json").read_text())
assert terrain["earthHash"]==earth["hash"]
def unpack(s,dtype):return np.frombuffer(base64.b64decode(s),dtype=dtype)
fine=earth["fine"];land=np.zeros((180*fine,360*fine),np.bool_)
edges=unpack(earth["fineEdges"],"<u2");offsets=unpack(earth["fineOffsets"],"<u4")
for y in range(len(land)):
    for a,b in zip(edges[offsets[y]:offsets[y+1]:2],edges[offsets[y]+1:offsets[y+1]:2]):land[y,a:b]=1
coarse=earth["coarse"];old=np.zeros((180*coarse,360*coarse),np.uint8)
runs=base64.b64decode(earth["coarseRuns"]);rows=unpack(earth["coarseOffsets"],"<u4")
for y in range(len(old)):
    a=0
    for i in range(rows[y],rows[y+1]):
        b,v=struct.unpack_from("<HB",runs,i*3);old[y,a:b]=v;a=b

# Cost computed at ~2.2 km and output sampled at 1.1 km. Elevation input ~4 km, 1:10m physical rivers.
Q=50;P=100;W,H=360*Q,180*Q;rad=math.pi/180
elevation={};rivers={}
for k,e,r in terrain["chunks"]:
    h=np.frombuffer(zlib.decompress(base64.b64decode(e)),dtype="<i2").reshape(25,25)*10.0
    elevation[k]=np.asarray(Image.fromarray(h.astype(np.float32)).resize((Q,Q),Image.Resampling.BILINEAR))
    rv=np.unpackbits(np.frombuffer(zlib.decompress(base64.b64decode(r)),np.uint8))[:Q*Q].reshape(Q,Q)
    rivers[k]=rv
def sampleTerrain(x,y):
    elev=np.empty((len(y),len(x)),np.float32);river=np.empty_like(elev)
    for tx in range(x[0]//Q,x[-1]//Q+1):
        a,b=max(tx*Q,x[0]),min((tx+1)*Q,x[-1]+1)
        for ty in range(y[0]//Q,y[-1]//Q+1):
            c,d=max(ty*Q,y[0]),min((ty+1)*Q,y[-1]+1)
            key=ty*360+tx%360
            src=np.s_[c-ty*Q:d-ty*Q,a-tx*Q:b-tx*Q];dst=np.s_[c-y[0]:d-y[0],a-x[0]:b-x[0]]
            elev[dst]=elevation[key][src];river[dst]=rivers[key][src]
    return elev,river
def geography(x,y,k):
    return land[(y[:,None]*fine//k),((x[None,:]%(360*k))*fine//k)]&(old[(y[:,None]*coarse//k),((x[None,:]%(360*k))*coarse//k)]>1)
def walk(lng,lat,budget):
    # A local least-cost front. Water is never an edge, diagonals cannot cut corners.
    radius=budget*1.10
    rx=math.ceil(radius/111/math.cos(lat*rad)*Q)+4;ry=math.ceil(radius/111*Q)+4
    cx=int((lng+180)*Q)%W;cy=int((90-lat)*Q)
    x=np.arange(cx-rx,cx+rx+1);y=np.arange(max(0,cy-ry),min(H,cy+ry+1))
    xx=((x+.5)/Q-180)[None,:];yy=(90-(y+.5)/Q)[:,None]
    dx=(xx-lng)*111.195*np.cos((yy+lat)*rad/2);dy=(yy-lat)*111.195
    distance=np.hypot(dx,dy);base=geography(x,y,Q)
    climate=bio[np.minimum(bio.shape[0]-1,(y[:,None]+.5)*bio.shape[0]//H).astype(int),((x[None,:]%W+.5)*bio.shape[1]//W).astype(int)]
    elev,river=sampleTerrain(x,y)
    riverNear=np.asarray(Image.fromarray((river*255).astype(np.uint8)).filter(ImageFilter.MaxFilter(7)))>0
    polar=(abs(yy)>=66)|((xx>=60)&(xx<180)&(yy>=55))|np.isin(climate,(10,14,17))
    difficult=np.isin(climate,(1,6,9,12,18))
    # Preserve the towns but not a claim into hard-climate wilderness. Actual river valleys permit narrow access
    # (e.g. the Nile); mountain and taiga remain expensive and do not become wide free corridors.
    allowed=base&(~polar|(distance<12))&(~difficult|(distance<18)|((climate==12)&riverNear))
    # Water, climate, altitude and local grading; no synthetic mountains.
    gy,gx=np.gradient(elev)
    cost=1+np.minimum(2.5,np.maximum(0,elev)/1500)+np.minimum(3,np.hypot(gx,gy)/220)
    cost+=np.where(difficult,1.3,0)+np.where(polar,1.8,0)
    cost=np.asarray(cost,np.float32)
    sy=cy-int(y[0]);sx=rx
    # Canonical dry pads can be exactly on a coarse cost-cell corner; choose the nearest eligible cost sample.
    if not allowed[sy,sx]:
        pp=np.argwhere(allowed[max(0,sy-2):sy+3,max(0,sx-2):sx+3])
        if not len(pp):raise ValueError(f"No reachable dry seed at {lng},{lat}")
        pp+=np.array([max(0,sy-2),max(0,sx-2)]);sy,sx=min(pp.tolist(),key=lambda z:(z[0]-sy)**2+(z[1]-sx)**2)
    height,width=allowed.shape;g=np.full(allowed.shape,np.inf,np.float64);g[sy,sx]=0
    queue=[(0.0,sy,sx)];ls=np.cos((90-(y+.5)/Q)*rad)*111.195/Q;dykm=111.195/Q
    directions=((-1,0),(1,0),(0,-1),(0,1),(-1,-1),(-1,1),(1,-1),(1,1))
    while queue:
        v,a,b=heapq.heappop(queue)
        if v!=g[a,b] or v>budget:continue
        for da,db in directions:
            c,d=a+da,b+db
            if c<0 or d<0 or c>=height or d>=width or not allowed[c,d]:continue
            if da and db and not(allowed[a,d] and allowed[c,b]):continue
            length=math.hypot(dykm*da,float(ls[c])*db)
            # Major rivers are soft political boundaries, not certified game roads. Crossing a river cell
            # consumes additional reach, while contiguous valley land can still join the same realm.
            crossing=7 if river[a,b]!=river[c,d] else 0
            nv=v+length*float((cost[a,b]+cost[c,d])*.5)+crossing
            if nv<g[c,d] and nv<=budget:g[c,d]=nv;heapq.heappush(queue,(nv,c,d))
    # Political sampling at double density with interpolation. Disconnected / ineligible land never grows.
    finite=np.isfinite(g);g=np.where(finite,g/budget,1.15).astype(np.float32)
    # Continuous cost iso-contour, not the rectangular outline of the Dijkstra cells.
    # A one-cell low-pass regularizes quantization; neither water nor forbidden climate can be filled.
    cost_image=Image.fromarray(np.rint(np.clip(g,0,1.15)*200).astype(np.uint8))
    soft=cost_image.filter(ImageFilter.GaussianBlur(.9))
    score=np.asarray(soft.resize((width*2,height*2),Image.Resampling.BILINEAR),np.float32)/200
    X=np.arange(x[0]*2,(x[-1]+1)*2);Y=np.arange(y[0]*2,(y[-1]+1)*2)
    connected=np.asarray(Image.fromarray((finite.astype(np.uint8)*255)).filter(ImageFilter.MaxFilter(3)))>0
    mask=geography(X,Y,P)&(score<1)&np.repeat(np.repeat(connected&allowed,2,axis=0),2,axis=1)
    # Exact dry anchor belongs to the city; do not let resampling shift the city out of its province.
    px=int((lng+180)*P)% (360*P);px+=round((X[0]-px)/(360*P))*(360*P)
    while px<X[0]:px+=360*P
    py=int((90-lat)*P);iy,ix=py-Y[0],px-X[0]
    if 0<=iy<len(Y) and 0<=ix<len(X) and geography(X,Y,P)[iy,ix]:
        mask[iy,ix]=True
        connected_mask=Image.fromarray(mask.astype(np.uint8)).copy()
        ImageDraw.floodfill(connected_mask,(ix,iy),2)
        mask=np.asarray(connected_mask)==2
    return X,Y,score,mask
def enc(data):return base64.b64encode(data).decode("ascii")
def bake(pads,file):
    tiles={}
    for f in sorted(factions,key=lambda f:f["number"]):
        for i in range(3):
            lng,lat=pads[f'{f["key"]}.{i+1:02d}']
            budget=(120,72,61)[i] if f["capitalEra"]==3 else (101,65,56)[i]
            X,Y,score,mask=walk(lng,lat,budget)
            for tx in range(X[0]//P,X[-1]//P+1):
                a,b=max(tx*P,X[0]),min((tx+1)*P,X[-1]+1)
                for ty in range(Y[0]//P,Y[-1]//P+1):
                    c,d=max(ty*P,Y[0]),min((ty+1)*P,Y[-1]+1)
                    src=np.s_[c-Y[0]:d-Y[0],a-X[0]:b-X[0]];dst=np.s_[c-ty*P:d-ty*P,a-tx*P:b-tx*P]
                    valid=mask[src];sc=score[src]
                    if not valid.any():continue
                    k=ty*360+tx%360
                    if k not in tiles:tiles[k]=(np.zeros((P,P),np.uint8),np.full((P,P),np.inf,np.float32))
                    out,best=tiles[k];col=out[dst];cost=best[dst];owner=col&31
                    dispute=valid&(owner!=0)&(owner!=f["number"])&(abs(cost-sc)<.035)
                    win=valid&(sc<cost);col[win]=f["number"];cost[win]=sc[win];col[dispute]|=32
    payload=[];area=0
    for k,(t,_) in sorted(tiles.items()):
        a=t.ravel();starts=np.r_[0,np.flatnonzero(a[1:]!=a[:-1])+1,len(a)]
        packed=b"".join(struct.pack("<HB",int(b-a0),int(a[a0])) for a0,b in zip(starts,starts[1:]))
        payload.append([k,enc(packed)])
        yy=k//360*P+np.arange(P)+.5
        area+=np.sum((t&31)>0,axis=1)@((111.195/P)**2*np.cos((90-yy/P)*rad))
    out={"version":3,"tilePixels":P,"earthHash":earth["hash"],"terrainHash":terrain["hash"],"padsHash":hashlib.sha256(json.dumps(pads,sort_keys=True,separators=(",",":")).encode()).hexdigest(),"tiles":payload}
    out["hash"]=hashlib.sha256(json.dumps(out,separators=(",",":"),sort_keys=True).encode()).hexdigest()
    dest=CANON/file;dest.write_text(json.dumps(out,separators=(",",":"))+"\n",encoding="utf-8")
    print(dest.name,"chunks",len(payload),"area km2",round(area),"hash",out["hash"],flush=True)
padfile=Path(sys.argv[1]) if len(sys.argv)>1 else CANON/"cityPads.v2.json"
pads=json.loads(padfile.read_text(encoding="utf-8"))
bake(pads,"polities.v3.json")
bake(earth["pads"],"polities.legacy.v3.json")
