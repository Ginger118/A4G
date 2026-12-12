(() => {
  const args=new URLSearchParams(location.search);
  if(parent!==window||args.has('run')||args.has('embed'))return;
  const view={'#topology':'stack','#stack':'stack','#actions':'actions','#experiments':'actions'}[location.hash]||'wave';
  location.replace('/?view=unified&model='+view);
})();
