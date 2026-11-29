const $ = s => document.querySelector(s), inp = $('#a'), st = $('#s'), btn = $('#b');
const err = new URLSearchParams(location.search).get('err');
if (err) { st.textContent = err; st.className = 'err'; }
launcher.last().then(v => { inp.value = v || ''; inp.focus(); inp.select(); });
async function go() {
  st.className = ''; st.textContent = 'Conectando…'; btn.disabled = true;
  const r = await launcher.connect(inp.value);
  if (!r.ok) { st.textContent = r.error; st.className = 'err'; btn.disabled = false; inp.focus(); }
}
btn.onclick = go;
inp.onkeydown = e => { if (e.key === 'Enter') go(); };
