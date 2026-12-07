const p = new URLSearchParams(location.search)
const url = p.get('u') || ''
const kind = p.get('k') === 'malware' ? 'malware' : 'phishing'
let host = url
try { host = new URL(url).hostname } catch {}

const TEXT = {
  phishing: ['Phishing site', 'This site may try to steal your passwords or card details',
    'It is listed as a phishing site: it imitates a real website (a bank, Google, Apple, PayPal, a delivery service…) to trick you into typing your login or payment details.'],
  malware: ['Malware site', 'This site may try to install harmful software',
    'It is listed as currently spreading malware – programs that can damage your Mac, steal your data or hold your files for ransom.'],
}
const [tag, title, desc] = TEXT[kind]
document.title = `Dangerous site – ${host}`
$('#tag').textContent = '⚠ ' + tag
$('#title').textContent = title
$('#desc').textContent = desc
$('#url').textContent = url
$('#why').textContent = 'Argon checked this address against community lists of known phishing and malware sites (malware-filter, built from PhishTank, OpenPhish, PhishStats and URLhaus). The check ran on this computer – the address was not sent anywhere. Lists can occasionally be wrong; continue only if you are sure this site is safe.'
$('#back').onclick = () => { if (history.length > 1) history.back(); else location.href = `${location.protocol}//newtab/` }
$('#proceed').onclick = async () => {
  await call('guard.proceed', url)
  location.replace(url)
}
ready.then(() => $('#back').focus())
