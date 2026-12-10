const white = [0,2,4,5,7,9,11];
export const LEVELS = [
 {name:'ドレミファソ', range:'まんなかの ド〜ソ', notes:[60,62,64,65,67], from:60,to:71},
 {name:'ドから うえのドまで',range:'まんなかの ド〜うえのド',notes:[60,62,64,65,67,69,71,72],from:60,to:72},
 {name:'したのラ・シと うえのド・レ・ミ',range:'したのラ〜うえのミ',notes:[57,59,60,62,64,65,67,69,71,72,74,76],from:57,to:76},
 {name:'ひろげよう',range:'したのファ〜うえのソ',notes:[53,55,57,59,60,62,64,65,67,69,71,72,74,76,77,79],from:53,to:79},
 {name:'くろいけん',range:'まんなかの ド〜シと くろいけん',notes:Array.from({length:12},(_,i)=>60+i),from:60,to:72}
];
const names=['ド','ド♯（レ♭）','レ','レ♯（ミ♭）','ミ','ファ','ファ♯（ソ♭）','ソ','ソ♯（ラ♭）','ラ','ラ♯（シ♭）','シ'];
export const isWhite = m => white.includes((m%12+12)%12);
export function noteName(m){return (m<60?'したの':m>=72?'うえの':'')+names[(m%12+12)%12]}
export function blackHint(m){return isWhite(m)?'':`${noteName(m-1)}の みぎの くろ`}
export function questions(notes, random=Math.random){let out=[]; while(out.length<10){let pool=[...notes]; for(let i=pool.length-1;i>0;i--){let j=Math.floor(random()*(i+1)); [pool[i],pool[j]]=[pool[j],pool[i]]} if(pool.length>1&&pool[0]===out.at(-1)) [pool[0],pool[1]]=[pool[1],pool[0]]; out.push(...pool)} return out.slice(0,10)}
export const stars = mistakes => mistakes===0?3:mistakes<=2?2:1;
export function judge(target,heard){return target===heard?'exact':((target-heard)%12===0?'octave':'wrong')}
