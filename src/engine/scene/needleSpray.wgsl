// Silhouette of secondary twigs on either side of one original folded bough. Also used when baking the distant
// atlas. All marks are in branch coordinates, so the needles never crawl when the camera or tree moves.
fn needleCoverage(uv: vec2f) -> f32 {
  if (uv.x >= 128.0) {
    // Leaf clumps: two tilted layers of rounded leaflets. Holes get larger near the trailing outer twigs.
    let id = floor(uv.x)-128.0;
    let u = fract(uv.x);
    let v = uv.y;
    let p = vec2f(u*8.0+v*1.1 + id*.37, v*5.2-u*1.7);
    let row=floor(p.y);
    let q=fract(p+vec2f(row*.43,0.0))-.5;
    let leaf=1.0-dot(q*vec2f(2.42,1.70),q*vec2f(2.42,1.70));
    let cluster=.35+.26*sin(u*15.0+id+v*3.1)+.19*cos(v*9.0-id*.73);
    return min(leaf+.36*(1.0-abs(v)),cluster + .44 - abs(v)*.72);
  }
  let branch = floor(uv.x);
  let u = fract(uv.x);
  let side = abs(uv.y);
  let bias = fract(branch * 0.618) - 0.5;
  let ribs = u*(7.8 + bias*2.4) - side*(0.78 + 0.35*u) + bias + sin(u*14.0+branch)*0.20;
  let spray = 1.0 - abs(fract(ribs)*2.0-1.0);
  let teeth = 1.0 - abs(fract(u*32.0-side*2.8+spray*.37+bias)*2.0-1.0);
  return 0.07 + 0.65*spray*spray + 0.28*teeth - side;
}
