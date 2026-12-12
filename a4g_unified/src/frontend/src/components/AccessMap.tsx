export default function AccessMap(){
 const route='M60 236 138 191 183 191 259 147 302 147 367 109';
 return <figure className="access-map" aria-label="实体、接口和空间指标的连接示意">
  <svg aria-hidden="true" viewBox="0 0 456 302">
   <g className="access-ticks" fill="none"><path d="M183 191 230 219h55l82-110M138 191 115 166H84"/></g>
   <g className="access-ticks" fill="none"><path d="M20 45v-12h12m392 0h12v12M20 264v12h12m392 0h12v-12"/><path strokeDasharray="1 12" d="M48 33h360M48 276h360"/></g>
   <g fill="none" className="access-route"><path d={route}/><path className="access-signal" pathLength="100" d={route}/></g>
   <g className="access-stations"><circle cx="60" cy="236" r="4"/><rect x="177" y="185" width="12" height="12"/><path d="m367 101 7 8-7 8-7-8Z"/></g>
   <g className="access-labels"><text x="50" y="257">实体</text><text x="168" y="216">接口</text><text x="350" y="91">空间指标</text></g>
  </svg>
 </figure>;
}
