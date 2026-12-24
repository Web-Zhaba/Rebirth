
"""Audit and normalize the fixed, measured Lakes aggregate-only survey; never fetch or invent a road.
Usage: python scripts/import-lakes-mapped-proof.py RAW_OSM_DIR ROAD_SURVEY_DIR
The two directories contain the original public-source inputs and the road-specialist survey.
"""
import hashlib
import json
import math
import pathlib
import sys

raw, survey = map(pathlib.Path, sys.argv[1:3])
sidecar = survey / "lakes-approved-mapped-aggregate-corridor-v2.json"
def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()
def read(p):
    return json.loads(p.read_bytes())
assert sha(sidecar) == "e25dfd133379837b9974a54eb3f8f7ac62f2f4c42da3efec08356de829b20d54"
s = read(sidecar)
r = read(survey / "lakes-aggregate-only-route-v8.json")
e = s["evidence"]
assert e["aggregateOnly"] and e["noLocalSurface"] and all(r["hydro"].values())
assert e["providerCounts"]["tiles.openfreemap.org"] == {"ok": 472, "fail": 0}
# Re-read the actual original OSM responses, not a routing-provider polyline.
nodes, ways = {}, {}
hashes = e["rawSourceHashes"]
for h in hashes:
    p = next(p for p in (raw / h["name"], survey / h["name"]) if p.exists())
    assert sha(p) == h["sha256"]
    for row in read(p)["elements"]:
        table = nodes if row["type"] == "node" else ways if row["type"] == "way" else None
        if table is not None and row.get("version", 0) >= table.get(row["id"], {}).get("version", 0):
            table[row["id"]] = row
def coord(n):
    return [nodes[n]["lon"], nodes[n]["lat"]]
def metres(a, b):
    rad = math.pi / 180
    q = math.sin((a[1]-b[1])*rad/2)**2 + math.cos(a[1]*rad)*math.cos(b[1]*rad)*math.sin((a[0]-b[0])*rad/2)**2
    return 12742000 * math.asin(math.sqrt(q))
def distance(points):
    return sum(metres(a, b) for a,b in zip(points,points[1:]))
a,b=s["a"],s["b"]
assert (a,b)==("community.lakes.01","settlement.lakes.01")
start,end=[-86.375,42.175],[-86.625,41.825]
assert r["detailed"][0]["points"][0]==start and r["detailed"][-1]["points"][-1]==end
assert metres(start,end)<65000
deck_by_way={x["osmWayId"]:x for x in e["bridges"]}
nbi_path=survey/"nbi-three-oaks.json"
nbi_record=read(nbi_path)["features"][0]["attributes"]
previous=start
previous_node=None
visited=set()
ground_count=0
deck_count=0
sections=[]
for i,x in enumerate(r["detailed"]):
    pts=x["points"]
    assert pts[0]==previous
    previous=pts[-1]
    kind=x["kind"]
    d={"kind":kind,"bridge":kind in ("mapped-river","official-dry-overpass"),"points":pts}
    if kind=="mapped-connector":
        assert i in (0,len(r["detailed"])-1)
        assert distance(pts)<=350 and x["metres"]<=350 and x["hydro"]=="land" and x["terrainProof"]=="buildableApproach"
        d.update(hydro="fine-dry",terrain="buildableApproach",surveyMetres=x["metres"])
    else:
        edges=x["sourceEdges"] if kind=="mapped-ground" else [{"wayId":x["wayId"],"version":x["version"],"nodes":x["nodes"]}]
        assert len(edges)==len(pts)-1 if kind=="mapped-ground" else len(edges)==1
        for j,edge in enumerate(edges):
            wid, version, ns = edge["wayId"],edge["version"],edge["nodes"]
            way=ways[wid]
            tags=way["tags"]
            assert way["version"]==version and tags.get("highway") and tags.get("tunnel","no")=="no"
            assert tags.get("access") not in ("private","no") and tags.get("motor_vehicle") not in ("private","no")
            assert previous_node is None or ns[0]==previous_node
            for n in ns if previous_node is None else ns[1:]:
                assert n not in visited
                visited.add(n)
            previous_node=ns[-1]
            original=way["nodes"]
            if kind=="mapped-ground":
                assert tags.get("bridge","no")=="no" and [coord(n) for n in ns]==pts[j:j+2]
                assert any(ns==original[k:k+2] or ns==original[k:k+2][::-1] for k in range(len(original)-1))
                ground_count+=1
            else:
                assert tags.get("bridge","no")!="no" and tags.get("layer")=="1"
                assert ns==original or ns==original[::-1]
                assert [coord(n) for n in ns]==pts
                deck_count+=1
        if kind=="mapped-ground":
            d.update(hydro="mapped-dry",hydroZ12="land",hydroZ14="land",topology="exact-source",sourceEdges=edges)
        else:
            deck=deck_by_way[x["wayId"]]
            assert deck["points"]==pts and deck["sourceNodeIds"]==x["nodes"]
            assert deck["topology"]=="private-interior" and deck["bankProof"]=="both-dry"
            assert all(y["point"]==pts[j] and y["land"] in ("forest","meadow","rock","sand") and 0<=y["slope"]<=36
                       for y,j in zip(x["banks"],(0,-1))) and len(x["banks"])==2
            assert distance(pts)<=180 and x["m"]<=180
            d.update(osmWayId=x["wayId"],osmWayVersion=x["version"],osmNodeIds=x["nodes"],layer=int(ways[x["wayId"]]["tags"]["layer"]),
                     hydroZ12=deck["hydroZ12"],hydroZ14=deck["hydroZ14"],bankProof="both-dry",
                     banks=x["banks"],topology="private-interior",deckMetres=distance(pts),surveyMetres=x["m"])
            if kind=="official-dry-overpass":
                # Exact source graph, not an XY intersection, connects the road.
                assert x["wayId"]==42002068
                assert all(set(x["nodes"]).isdisjoint(ways[wid]["nodes"]) for wid in (35031427,42002076))
                n=deck["nbi"]
                assert n["id"]==nbi_record["STRUCTURE_NUMBER_008"] and n["inspectionRaw"]==nbi_record["DATE_OF_INSPECT_090"]
                assert n["openStatus"]=="A" and n["clearanceM"]==4.98
                assert nbi_record["FACILITY_CARRIED_007"]=="THREE OAKS ROAD" and nbi_record["FEATURES_DESC_006A"]=="I-94"
                lidar=deck["lidar"]
                assert sha(survey/"three-oaks-2015.laz")==lidar["sourceSha256"]
                assert sha(survey/"three-oaks-lidar-profile.json")==lidar["profileSha256"]
                assert sha(survey/"three-oaks-original-returns.csv")==lidar["observedReturnsCsvSha256"]
                assert len(lidar["observations"])==37 and all(v["measurements"]>=25 for v in lidar["observations"][:-1]) and lidar["observations"][-1]["measurements"]>=15
                d["official"]={
                    "nbiId":n["id"],"inventoryYear":n["year"],"inspection":n["inspection"],"openStatus":n["openStatus"],
                    "clearanceM":n["clearanceM"],"lengthM":n["lengthM"],"widthM":n["widthM"],"location":n["sourcePosition"],
                    "carries":nbi_record["FACILITY_CARRIED_007"],"crosses":nbi_record["FEATURES_DESC_006A"],"sourceUrl":n["sourceUrl"],
                    "recordSha256":n["sourceRecordSha256"],"lidar":lidar,
                    "separatedOsmWayIds":[35031427,42002076]
                }
    sections.append(d)
assert previous==end and ground_count==1004 and deck_count==5 and len(visited)==1010
total=math.ceil(sum(distance(x["points"]) for x in sections))
assert total==s["metres"]==55546
# Link coordinates must exactly match the specialist's already independently validated route.
def flatten(xs):
    return [p for i,x in enumerate(xs) for p in x["points"][int(i>0):]]
assert flatten(sections)==flatten(s["link"]["sections"])
hashes += [{"name":p.name,"sha256":sha(p)} for p in (sidecar,nbi_path,survey/"three-oaks-2015.laz",survey/"three-oaks-lidar-profile.json",survey/"three-oaks-original-returns.csv")]
proof={"kind":"official-mapped-aggregate-v1","aggregateOnly":True,"open":True,
       "id":f"mapped-aggregate:{a}:{b}","a":a,"b":b,"metres":total,
       "link":{"from":a,"to":b,"level":"dirt","sections":sections},
       "source":{"map":"OpenStreetMap","hydrology":"OpenFreeMap","dem":"Terrarium","observedAt":e["observedAt"],"rawSourceHashes":hashes}}
out=pathlib.Path(__file__).resolve().parents[1]/"data"/"official-corridors"/"lakes.v1.json"
out.parent.mkdir(parents=True,exist_ok=True)
out.write_text(json.dumps(proof,ensure_ascii=False,separators=(",",":"))+"\n",encoding="utf-8",newline="\n")
print(json.dumps({"metres":total,"groundEdges":ground_count,"wholeMappedDecks":deck_count,"distinctSourceNodes":len(visited),
                  "verifiedOriginalOSMFiles":18,"proofSha256":sha(out),"normalizedSourceSha256":sha(sidecar)},indent=2))
