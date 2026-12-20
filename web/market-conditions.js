function marketConditions(bars,opts={}){
 const windows=opts.ma||[5,10,20,40],n=opts.days||3,platformDays=opts.platform||5;
 const points=Array(7).fill(null);
 if(!bars?.length)return points;
 const [o,h,l,c,v,oi]=bars[0],prior=bars.slice(1),last=prior[0];
 const direction=(up,down)=>up&&!down?100:down&&!up?0:50;
 const avg=(n,start=0)=>bars.slice(start,start+n).reduce((sum,b)=>sum+b[3],0)/n;
 if(bars.length>Math.max(...windows)){
   const periods=windows,ma=periods.map(n=>Number(avg(n).toFixed(9)));
   points[0]=direction(windows.slice(2).every(n=>c>bars[n][3]),windows.slice(2).every(n=>c<bars[n][3]));
   points[1]=direction(c>ma[2]&&c>ma[3],c<ma[2]&&c<ma[3]);
   points[2]=direction(ma.slice(1).every((v,i)=>v<ma[i]),ma.slice(1).every((v,i)=>v>ma[i]));
 }
 if(prior.length>=n+4){
   const base=bars.slice(n,n+5),recent=bars.slice(0,n);
   const floor=opts.level||Math.min(...base.map(b=>b[2])),ceil=opts.level||Math.max(...base.map(b=>b[1]));
   const small=h>l&&Math.abs(c-o)<=(h-l)*0.4;
   points[3]=direction(small&&recent.every(b=>b[3]>=floor)&&Math.min(...recent.map(b=>b[2]))<=floor*1.005&&Math.min(o,c)-l>h-Math.max(o,c),
     small&&recent.every(b=>b[3]<=ceil)&&Math.max(...recent.map(b=>b[1]))>=ceil*.995&&h-Math.max(o,c)>Math.min(o,c)-l);
 }
 if(prior.length>=platformDays){
   const base=prior.slice(0,platformDays),top=Math.max(...base.map(b=>b[1])),bottom=Math.min(...base.map(b=>b[2]));
   const platform=bottom>0&&top/bottom<=1+(opts.width||5)/100&&v>(opts.volume||1.2)*base.reduce((sum,b)=>sum+b[4],0)/platformDays;
   points[4]=direction(platform&&c>(opts.level||top)&&c>o,platform&&c<(opts.level||bottom)&&c<o);
 }
 if(last){
   points[5]=direction(v>=last[4]&&c>last[3],v>=last[4]&&c<last[3]);
   if(Number.isFinite(oi)&&Number.isFinite(last[5]))points[6]=direction(oi>last[5]&&c>last[3],oi>last[5]&&c<last[3]);
 }
 if(opts.continuous){
  const score=z=>Number.isFinite(z)?Math.round((50+50*Math.tanh(z))*100)/100:null;
  const change=(x,y)=>y>0?(x-y)/y:NaN;
  if(bars.length>Math.max(...windows)){
   const [a,b,u,d]=windows,m=windows.map(n=>avg(n));
   points[0]=score((change(m[2],avg(u,1))+change(m[3],avg(d,1)))/.004);
   points[1]=score((change(c,m[2])+change(c,m[3]))/.06);
   points[2]=score((change(m[0],m[1])+change(m[1],m[2])+change(m[2],m[3]))/.045);
  }
  const move=last?change(c,last[3]):NaN;
  const pressure=Math.tanh(move/.015);
  const mean=prior.slice(0,5).reduce((sum,r)=>sum+r[4],0)/5;
  points[5]=prior.length>=5&&mean>0&&v>0?score(pressure*v/mean):null;
  points[6]=last&&Number.isFinite(oi)&&last[5]>0?score(pressure*change(oi,last[5])/.03):null;
 }
 return points;
}
