"""Non-destructive checks against a running synthetic local test server."""
import json
import urllib.error
import urllib.request

URL = 'http://127.0.0.1:9842'


def request(path, headers=None, body=None):
    req = urllib.request.Request(URL + path, data=body, headers=headers or {}, method='PUT' if body else 'GET')
    try:
        with urllib.request.urlopen(req, timeout=3) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, None


status, state = request('/api/state')
assert status == 200
assert request('/server.py')[0] == 404
assert request('/local-data/homestay.sqlite3')[0] == 404
assert request('/api/state', {'Origin': 'https://example.com'})[0] == 403
assert request('/api/state', {'Host': 'evil.example'})[0] == 403
body = json.dumps({'revision': state['revision'], 'data': {'version': 999}}).encode()
assert request('/api/state', {'Content-Type':'application/json','X-HomeStay-Request':'1'}, body)[0] == 400
assert request('/api/state')[1]['revision'] == state['revision']
print('HTTP checks passed: private files, cross-origin/rebinding and invalid writes rejected; revision unchanged.')
