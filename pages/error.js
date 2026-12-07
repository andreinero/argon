const p = new URLSearchParams(location.search)
const url = p.get('u') || ''
const code = p.get('c') || ''
const desc = p.get('d') || ''
const MESSAGES = {
  ERR_NAME_NOT_RESOLVED: ['That address doesn’t exist', 'The domain couldn’t be found. Check the spelling.'],
  ERR_INTERNET_DISCONNECTED: ['You’re offline', 'Check your network connection.'],
  ERR_CONNECTION_REFUSED: ['Connection refused', 'The site isn’t accepting connections right now.'],
  ERR_CONNECTION_TIMED_OUT: ['The site took too long', 'It may be down or blocked on this network.'],
  ERR_CERT_AUTHORITY_INVALID: ['Connection not private', 'The site’s certificate isn’t trusted. Someone may be trying to intercept your connection.'],
  ERR_CERT_COMMON_NAME_INVALID: ['Connection not private', 'The certificate belongs to a different site.'],
  ERR_CERT_DATE_INVALID: ['Connection not private', 'The site’s certificate has expired or isn’t valid yet.'],
  ERR_BLOCKED_BY_CLIENT: ['Blocked by the shield', 'This address is on a filter list of known ad or tracking domains.'],
  ERR_BLOCKED_BY_RESPONSE: ['The site refused to be shown here', ''],
}
document.title = 'Can’t open page'
if (code === 'crash') {
  $('#code').textContent = 'X_X'
  $('#title').textContent = 'This tab crashed'
  $('#desc').textContent = `Reason: ${desc}. Reloading usually fixes it.`
} else {
  const [title, text] = MESSAGES[desc] || ['This page can’t be opened', '']
  $('#code').textContent = code.replace('-', '−')
  $('#title').textContent = title
  $('#desc').textContent = [text, desc].filter(Boolean).join(' · ')
}
$('#url').textContent = url
$('#retry').onclick = () => { if (url) location.href = url }
$('#back').onclick = () => history.go(-2)
