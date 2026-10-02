# ZTE WebUI API: login, unread SMS, mark-as-read and delete

This document is reconstructed from the supplied HAR capture of the router WebUI at `http://192.168.0.1/`.

Captured firmware/WebUI details relevant to the protocol:

- `wa_inner_version = BD_MF79UV1.0.0B05`
- `cr_version = ""`
- WebUI title/config identifies the device family as a ZTE hostless/UFI modem.
- The API is not a formal REST API. It is a CGI-style interface with two main endpoints:
  - `GET /goform/goform_get_cmd_process`
  - `POST /goform/goform_set_cmd_process`

The exact behavior below is what the supplied capture and bundled WebUI JavaScript support. Some parameters may be tolerated when omitted, but where the WebUI always sends them this document keeps them for compatibility.

---

## 1. Important protocol properties

### Base URL

```text
http://192.168.0.1
```

### Transport

The captured WebUI uses plain HTTP, not HTTPS.

The login password is only Base64-encoded. Base64 is not encryption, so credentials and SMS contents are recoverable by anyone who can sniff the HTTP traffic on the local network.

### Session cookie

Authentication state is carried by a cookie named:

```text
stok=<session token>
```

Use a real cookie jar/session and let the router replace this cookie.

In the HAR, the browser already had a pre-login `stok` before the capture started. A successful `LOGIN` response then returned a new cookie:

```http
Set-Cookie: stok=<new token>;path=/;HttpOnly=1;Expires=Mon, 1 Jan 2050 00:00:00 GMT
```

Therefore:

- do not hardcode `stok`;
- preserve cookies between requests;
- after login, use the newly returned `stok`;
- the HAR does **not** prove how the very first pre-login `stok` is issued, because it existed before recording began.

### HTTP status and MIME type

The router generally returns HTTP `200` even for application-level failures. Check the JSON body, not only the HTTP status.

Also, JSON responses in the capture are frequently returned as:

```http
Content-Type: text/html
```

Do not require `application/json` before parsing.

### Compatibility headers used by the WebUI

GET requests normally carry:

```http
Accept: application/json, text/javascript, */*; q=0.01
Referer: http://192.168.0.1/index.html
X-Requested-With: XMLHttpRequest
Cookie: stok=...
```

POST requests additionally carry:

```http
Origin: http://192.168.0.1
Content-Type: application/x-www-form-urlencoded; charset=UTF-8
```

The HAR proves that the WebUI sends these headers; it does not prove every one is mandatory. Reproducing them is the safest compatibility choice.

### `isTest=false`

Almost every WebUI request includes:

```text
isTest=false
```

Keep it.

### `_` cache-buster parameter

GET requests made through jQuery have an extra parameter such as:

```text
_=1790974287068
```

This comes from `cache: false` and is effectively a timestamp/cache-buster. It is WebUI plumbing rather than part of the logical command. It is safe to generate a current millisecond timestamp when maximum fidelity is desired.

---

## 2. Endpoint model

### GET commands

Read operations use:

```http
GET /goform/goform_get_cmd_process
```

The operation is selected with `cmd`.

Example:

```text
/goform/goform_get_cmd_process?isTest=false&cmd=sms_unread_num&multi_data=1
```

### POST commands

Mutating operations use:

```http
POST /goform/goform_set_cmd_process
Content-Type: application/x-www-form-urlencoded
```

The operation is selected with `goformId`.

Example form body:

```text
isTest=false&goformId=SET_MSG_READ&msg_id=68%3B&tag=0&AD=...
```

---

# 3. Login

## 3.1 Optional: check current login state

```http
GET /goform/goform_get_cmd_process?isTest=false&cmd=loginfo&multi_data=1
```

Observed states:

Logged out:

```json
{"loginfo":""}
```

Logged in:

```json
{"loginfo":"ok"}
```

This is useful for deciding whether a saved `stok` is still logically valid.

---

## 3.2 Encode the password

This firmware has `PASSWORD_ENCODE = true`.

The WebUI sends:

```text
Base64(password)
```

This is ordinary Base64 encoding, not a password hash.

Do **not** send the plaintext password when reproducing this exact firmware behavior.

---

## 3.3 Login request

```http
POST /goform/goform_set_cmd_process
Content-Type: application/x-www-form-urlencoded; charset=UTF-8

isTest=false&goformId=LOGIN&password=<BASE64_PASSWORD>
```

Important: `LOGIN` is explicitly exempt from the `AD` protection described later. Do not add `AD` to login.

Observed successful response:

```json
{"result":"0"}
```

The WebUI login code treats both of these as success:

```text
result = "0"
result = "4"
```

Other result codes handled by the WebUI:

| `result` | WebUI interpretation |
|---|---|
| `0` | success |
| `4` | success |
| `1` | login failure |
| `2` | `duplicateUser` |
| `3` | bad password |
| `5` | special reject/not-logged-in condition; WebUI keeps the user logged out |

On successful login, capture and use the new `stok` from `Set-Cookie`.

A useful verification immediately afterward is:

```http
GET /goform/goform_get_cmd_process?isTest=false&cmd=loginfo&multi_data=1
```

Expected:

```json
{"loginfo":"ok"}
```

---

# 4. SMS subsystem readiness

Immediately after login, the WebUI checks the SMS subsystem with:

```http
GET /goform/goform_get_cmd_process?isTest=false&cmd=sms_cmd_status_info&sms_cmd=1
```

Observed ready response:

```json
{
  "sms_cmd":"1",
  "sms_cmd_status_result":"3"
}
```

The same status convention is used by long-running SMS commands:

- `3` — completed/success;
- `2` — failure;
- other values — not finished yet. `1` was observed during deletion and the WebUI kept polling.

For a robust client, wait until the SMS subsystem reports `3` before relying on the SMS database. If it returns an intermediate state, retry after about one second.

---

# 5. Unread SMS count

```http
GET /goform/goform_get_cmd_process?isTest=false&cmd=sms_unread_num&multi_data=1
```

Example response:

```json
{
  "sms_unread_num":"48",
  "sms_dev_unread_num":"48",
  "sms_sim_unread_num":"0"
}
```

Fields:

- `sms_unread_num` — total unread count exposed by the WebUI;
- `sms_dev_unread_num` — unread messages in device storage;
- `sms_sim_unread_num` — unread messages on the SIM.

Interesting capture detail: the WebUI successfully queried this count before the recorded login completed. The HAR does **not** show unread message bodies being fetched before login, so do not assume the full SMS database is unauthenticated.

---

# 6. Fetch unread SMS messages

The exact unread-message query observed in the HAR is:

```http
GET /goform/goform_get_cmd_process?\
isTest=false&\
cmd=sms_data_total&\
page=0&\
data_per_page=5&\
mem_store=1&\
tags=1&\
order_by=order%20by%20id%20desc
```

Equivalent parameter set:

```text
isTest=false
cmd=sms_data_total
page=0
data_per_page=5
mem_store=1
tags=1
order_by=order by id desc
```

## Parameter meanings

### `page`

The captured UI starts at:

```text
page=0
```

So pagination is zero-based in this WebUI flow.

### `data_per_page`

The capture contains both small paged queries (`5`) and a bulk query (`500`).

For an automation that wants all unread SMS, either:

- page using `sms_unread_num` as the expected count; or
- request a sufficiently large `data_per_page`, such as the WebUI's bulk value `500`.

### `mem_store=1`

This is the value used throughout the captured WebUI for the device's SMS database. The capture does not establish the exact meaning of every other possible `mem_store` value, so do not invent mappings for values that were not observed.

### `tags=1`

`1` means unread incoming SMS.

The WebUI's message handling establishes these tag semantics:

| tag | meaning supported by WebUI code |
|---|---|
| `0` | incoming/read |
| `1` | incoming/unread |
| `2` | outgoing/sent-side message |
| `3` | outgoing message state used by the UI for a failed send |
| `4` | draft |
| `10` | broad/all-messages query used by the UI |

The important value for this task is:

```text
tags=1
```

### `order_by`

The WebUI uses:

```text
order by id desc
```

so the newest/highest IDs are returned first.

---

## 6.1 Response schema

Typical raw response:

```json
{
  "messages": [
    {
      "id": "95",
      "number": "MegaFon",
      "content": "FEFF0412...",
      "tag": "1",
      "date": "25,08,14,03,17,55,+12",
      "draft_group_id": "",
      "received_all_concat_sms": "1",
      "concat_sms_total": "2",
      "concat_sms_received": "2",
      "sms_class": "4"
    }
  ]
}
```

Fields relevant to a forwarding service:

- `id` — router-local SMS ID. Use this exact value for mark-as-read/delete.
- `number` — sender number or alphanumeric sender name; this is already plain text.
- `content` — encoded message body; see decoding below.
- `tag` — state; unread incoming messages have `"1"`.
- `date` — compact SMS timestamp.
- `received_all_concat_sms` — whether all pieces of a concatenated/multipart SMS have arrived.
- `concat_sms_total` — expected number of concatenated pieces.
- `concat_sms_received` — number of pieces currently received.
- `draft_group_id` / `sms_class` — retained by the WebUI but normally not needed for forwarding incoming messages.

### Multipart SMS nuance

The WebUI code can suppress incomplete concatenated SMS. In the captured configuration, messages with:

```text
received_all_concat_sms = "0"
```

are not intended to be shown as complete messages.

For a forwarding daemon, the safest behavior is to forward only when:

```text
received_all_concat_sms is absent OR != "0"
```

unless you deliberately want partial multipart messages.

---

# 7. Critical JSON parsing bug/quirk

`sms_data_total` can contain raw non-printable characters inside the JSON response, for example in an alphanumeric sender field. That makes the response invalid for strict JSON parsers.

The router's own WebUI contains a special `dataFilter` only for `sms_data_total`:

```js
data = data.replace(/[^ -~]/g, ' ')
```

In other words, before JSON parsing it replaces every character outside printable ASCII (`0x20..0x7E`) with a space.

This is important. A naïve client doing only:

```python
response.json()
```

may fail on a message that the router's own UI handles successfully.

Compatible parsing strategy:

```python
clean = re.sub(r'[^ -~]', ' ', response.text)
data = json.loads(clean)
```

Why this does not destroy the actual SMS body: `content` itself is transported as printable hexadecimal ASCII, so replacing raw non-printable bytes in the JSON envelope does not alter the encoded message text.

---

# 8. Decode SMS `content`

The WebUI does **not** treat `content` as UTF-8 text directly. It runs a hex-to-Unicode decoder.

Typical Cyrillic content looks like:

```text
0412044B043F043E043B043D0435043D...
```

Conceptually, split into hex Unicode code points/code units and convert to characters:

```text
0412 -> В
044B -> ы
043F -> п
...
```

Some messages begin with:

```text
FEFF
```

which decodes to Unicode BOM / `U+FEFF`. It is reasonable to strip a leading `U+FEFF` from the final user-visible text.

Minimal decoder for the common BMP messages seen in this capture:

```python
def decode_zte_sms(content: str) -> str:
    text = ''.join(chr(int(content[i:i+4], 16))
                   for i in range(0, len(content), 4))
    return text.lstrip('\ufeff')
```

The exact WebUI decoder uses a regex matching groups of 1–4 hex digits and converts each group with `String.fromCharCode`/surrogate handling. For the captured Russian/Latin SMS bodies, four-hex-digit grouping reproduces the visible message text correctly.

Do not hex-decode `number`; sender names/numbers are already plain text.

---

# 9. SMS timestamp

Example:

```text
25,08,14,03,17,55,+12
```

The WebUI prepends `20` to the first field before formatting, so the visible date becomes year `2025` in this example.

Practical field layout used by the UI:

```text
YY,MM,DD,hh,mm,ss,<timezone marker>
```

The WebUI formatter ignores the trailing timezone marker when displaying the message. Do not blindly interpret `+12` as `UTC+12`; preserve it separately unless you intentionally implement GSM SMS timezone semantics.

---

# 10. Mark message(s) as read

Opening a conversation in the WebUI collects all unread IDs for that sender and calls `SET_MSG_READ`.

This is a protected POST and therefore requires a fresh `AD` token, described in the next section.

For one message ID:

```http
POST /goform/goform_set_cmd_process
Content-Type: application/x-www-form-urlencoded; charset=UTF-8

isTest=false&
goformId=SET_MSG_READ&
msg_id=68%3B&
tag=0&
AD=<computed AD>
```

Decoded form fields:

```text
isTest=false
goformId=SET_MSG_READ
msg_id=68;
tag=0
AD=<computed AD>
```

For multiple IDs, the WebUI joins them with semicolons and adds a **trailing semicolon**:

```text
68;71;78;
```

The trailing `;` is part of the WebUI's canonical format and should be preserved.

Observed success response:

```json
{"result":"success"}
```

Unlike delete, the WebUI does not perform a separate `sms_cmd_status_info` completion poll for `SET_MSG_READ`.

The unread counter changed after this operation in the HAR, confirming `tag=0` transitions an incoming message from unread to read.

---

# 11. `AD` protection for mutating commands

This is the most important non-obvious part of the API.

The captured firmware has `ACCESSIBLE_ID_SUPPORT` enabled at runtime. For protected POST operations, the WebUI computes an `AD` value from two firmware/version strings plus a fresh server challenge called `RD`.

`LOGIN` and `SET_WEB_LANGUAGE` are explicitly exempt.

## 11.1 Get `rd0` and `rd1`

Request:

```http
GET /goform/goform_get_cmd_process?isTest=false&cmd=Language,cr_version,wa_inner_version&multi_data=1
```

Captured response:

```json
{
  "Language":"ru",
  "cr_version":"",
  "wa_inner_version":"BD_MF79UV1.0.0B05"
}
```

The WebUI maps:

```text
rd0 = wa_inner_version
rd1 = cr_version
```

For this exact capture:

```text
rd0 = "BD_MF79UV1.0.0B05"
rd1 = ""
```

First hash:

```text
base = MD5(rd0 + rd1)
```

For this firmware:

```text
base = 8c326013b4a4c1878a6f31e2f146a3f5
```

## 11.2 Fetch a fresh `RD`

Immediately before each protected POST, the WebUI performs:

```http
GET /goform/goform_get_cmd_process?isTest=false&cmd=RD
```

Example:

```json
{"RD":"610cdb50f9cbff100ae4e8a581a9f1a8"}
```

## 11.3 Compute `AD`

Formula from the router's own JavaScript:

```text
AD = MD5( MD5(rd0 + rd1) + RD )
```

For the example above:

```text
MD5("8c326013b4a4c1878a6f31e2f146a3f5" +
    "610cdb50f9cbff100ae4e8a581a9f1a8")
=
411fb82c6aef8596b397d19f846223aa
```

That exact `AD` is the one observed on the following `SET_MSG_READ` request in the HAR, so the reconstruction is verified against the capture.

Two more observed challenge/response pairs also match the formula exactly.

## 11.4 Treat `RD` as fresh/per-operation

The WebUI requests a new `RD` immediately before each protected POST:

```text
GET RD
POST SET_MSG_READ

GET RD
POST DELETE_SMS

GET RD
POST SET_MSG_READ
```

Do the same. Do not cache/reuse an old `RD` for later mutations.

Reference helper:

```python
import hashlib

def md5_hex(s: str) -> str:
    return hashlib.md5(s.encode('utf-8')).hexdigest()

def make_ad(rd0: str, rd1: str, rd: str) -> str:
    return md5_hex(md5_hex(rd0 + rd1) + rd)
```

---

# 12. Delete SMS

Deletion has two stages:

1. submit `DELETE_SMS`;
2. poll command status until the asynchronous delete completes.

## 12.1 Build `msg_id`

The WebUI joins IDs with `;` and appends a trailing semicolon.

Deleting IDs `95`, `94`, and `93`:

```text
95;94;93;
```

## 12.2 Get fresh `AD`

Before the POST:

```http
GET /goform/goform_get_cmd_process?isTest=false&cmd=RD
```

Then compute:

```text
AD = MD5(MD5(rd0 + rd1) + RD)
```

## 12.3 Submit delete

Observed request:

```http
POST /goform/goform_set_cmd_process
Content-Type: application/x-www-form-urlencoded; charset=UTF-8

isTest=false&
goformId=DELETE_SMS&
msg_id=95%3B94%3B93%3B&
notCallback=true&
AD=<computed AD>
```

Decoded fields:

```text
isTest=false
goformId=DELETE_SMS
msg_id=95;94;93;
notCallback=true
AD=<computed AD>
```

Observed immediate response:

```json
{"result":"success"}
```

**Important:** this only means the delete command was accepted. It does not mean deletion has finished.

`notCallback=true` is always emitted by the WebUI's delete helper. Part of its purpose exists in the JavaScript service wrapper, but it is also serialized and sent to the router. Keep it for fidelity.

---

## 12.4 Poll delete completion

Deletion uses SMS command number:

```text
sms_cmd=6
```

Poll:

```http
GET /goform/goform_get_cmd_process?cmd=sms_cmd_status_info&sms_cmd=6&isTest=false
```

Observed sequence in the HAR:

```json
{"sms_cmd":"6","sms_cmd_status_result":"1"}
```

then again:

```json
{"sms_cmd":"6","sms_cmd_status_result":"1"}
```

then:

```json
{"sms_cmd":"6","sms_cmd_status_result":"3"}
```

The WebUI logic is:

```text
2 -> fail
3 -> success
anything else -> wait ~1 second and poll again
```

Therefore a correct delete implementation must not stop at the initial `{"result":"success"}`.

Recommended defensive behavior:

- poll every ~1 second;
- stop on `3`;
- fail on `2`;
- add your own timeout/retry limit so a broken modem cannot block the worker forever.

---

# 13. Canonical end-to-end flow

For a daemon that forwards new SMS and then removes them, the most faithful flow is:

```text
1. Create HTTP session / cookie jar.

2. Optional:
   GET cmd=loginfo
   -> if loginfo == "ok", existing session may still be usable.

3. Login when needed:
   POST goformId=LOGIN
        password=Base64(password)
   -> require result "0" or "4"
   -> accept new stok cookie.

4. Load AD seed values:
   GET cmd=Language,cr_version,wa_inner_version&multi_data=1
   rd0 = wa_inner_version
   rd1 = cr_version

5. Ensure SMS subsystem ready:
   GET cmd=sms_cmd_status_info&sms_cmd=1
   -> wait for sms_cmd_status_result == "3".

6. Optional count:
   GET cmd=sms_unread_num&multi_data=1

7. Fetch unread messages:
   GET cmd=sms_data_total
       page=0
       data_per_page=<N>
       mem_store=1
       tags=1
       order_by=order by id desc

8. Before JSON parsing sms_data_total:
   replace raw chars outside ASCII 0x20..0x7E with spaces.

9. For every returned message:
   - verify tag == "1";
   - if received_all_concat_sms == "0", consider waiting;
   - decode content from hexadecimal Unicode;
   - strip leading U+FEFF if present;
   - forward/store the SMS;
   - only after successful forwarding decide whether to mark read and/or delete.

10. To mark read:
    GET cmd=RD
    AD = MD5(MD5(rd0 + rd1) + RD)
    POST goformId=SET_MSG_READ
         msg_id=<id;id;>
         tag=0
         AD=<AD>

11. To delete:
    GET cmd=RD
    AD = MD5(MD5(rd0 + rd1) + RD)
    POST goformId=DELETE_SMS
         msg_id=<id;id;>
         notCallback=true
         AD=<AD>
    -> require immediate result == "success"

12. Poll:
    GET cmd=sms_cmd_status_info&sms_cmd=6
    until result 3 (success) or 2 (failure).
```

---

# 14. Suggested reliable forwarding semantics

If this API is used for an SMS-to-Telegram bridge, avoid deleting a message merely because it was fetched.

A safer state machine is:

```text
UNREAD ON ROUTER
    -> fetched
    -> decoded
    -> delivered to Telegram successfully
    -> DELETE_SMS submitted
    -> delete status == 3
    -> done
```

If Telegram delivery fails, leave the SMS on the router so the next poll can retry it.

Because repeated polls can return the same unread message, use the router SMS `id` as an idempotency key in your own local state. If the process crashes after Telegram accepts the message but before the router deletes it, local deduplication prevents sending the same SMS twice after restart.

---

# 15. Minimal Python-style protocol sketch

This is intentionally a protocol sketch rather than a complete application:

```python
import base64
import hashlib
import json
import re
import time
import requests

BASE = "http://192.168.0.1"
s = requests.Session()
s.headers.update({
    "Accept": "application/json, text/javascript, */*; q=0.01",
    "Referer": f"{BASE}/index.html",
    "X-Requested-With": "XMLHttpRequest",
})


def get_cmd(cmd, **params):
    params = {"isTest": "false", "cmd": cmd, **params}
    return s.get(f"{BASE}/goform/goform_get_cmd_process", params=params)


def login(password):
    encoded = base64.b64encode(password.encode()).decode()
    r = s.post(
        f"{BASE}/goform/goform_set_cmd_process",
        data={
            "isTest": "false",
            "goformId": "LOGIN",
            "password": encoded,
        },
    )
    data = json.loads(r.text)
    if data.get("result") not in ("0", "4"):
        raise RuntimeError(f"login failed: {data}")


def md5(s_: str) -> str:
    return hashlib.md5(s_.encode()).hexdigest()


def get_ad(rd0, rd1):
    rd = json.loads(get_cmd("RD").text)["RD"]
    return md5(md5(rd0 + rd1) + rd)


def get_unread(limit=100):
    r = get_cmd(
        "sms_data_total",
        page=0,
        data_per_page=limit,
        mem_store=1,
        tags=1,
        order_by="order by id desc",
    )
    clean = re.sub(r"[^ -~]", " ", r.text)
    return json.loads(clean).get("messages", [])


def decode_sms(content):
    text = "".join(
        chr(int(content[i:i+4], 16))
        for i in range(0, len(content), 4)
    )
    return text.lstrip("\ufeff")


def delete_sms(ids, rd0, rd1, timeout=30):
    joined = ";".join(map(str, ids)) + ";"
    r = s.post(
        f"{BASE}/goform/goform_set_cmd_process",
        data={
            "isTest": "false",
            "goformId": "DELETE_SMS",
            "msg_id": joined,
            "notCallback": "true",
            "AD": get_ad(rd0, rd1),
        },
    )
    if json.loads(r.text).get("result") != "success":
        raise RuntimeError(f"delete submit failed: {r.text}")

    deadline = time.time() + timeout
    while time.time() < deadline:
        status = json.loads(
            get_cmd("sms_cmd_status_info", sms_cmd=6).text
        ).get("sms_cmd_status_result")

        if status == "3":
            return
        if status == "2":
            raise RuntimeError("delete failed")
        time.sleep(1)

    raise TimeoutError("delete did not complete")
```

To initialize `rd0`/`rd1`:

```python
versions = json.loads(
    get_cmd(
        "Language,cr_version,wa_inner_version",
        multi_data=1,
    ).text
)
rd0 = versions["wa_inner_version"]
rd1 = versions["cr_version"]
```

---

# 16. What is verified vs. not verified

## Verified directly from the supplied HAR + captured WebUI JavaScript

- login endpoint and fields;
- Base64 password encoding;
- successful login result `0` and WebUI acceptance of `4`;
- `stok` rotation on login;
- `loginfo=ok` logged-in state;
- SMS readiness command `sms_cmd=1`;
- unread count endpoint;
- unread SMS query with `tags=1`;
- exact message response fields;
- raw JSON sanitization behavior for `sms_data_total`;
- hexadecimal Unicode message decoding;
- `SET_MSG_READ` format;
- `DELETE_SMS` format;
- trailing semicolon in `msg_id`;
- `RD` challenge;
- exact `AD = MD5(MD5(rd0+rd1)+RD)` formula;
- `rd0 = wa_inner_version`, `rd1 = cr_version`;
- deletion completion polling with `sms_cmd=6`;
- status `3` success, `2` failure, intermediate `1` observed;
- fresh `RD` fetched before every protected mutation.

## Not established by this capture

- how a brand-new browser session receives its very first pre-login `stok`;
- whether all compatibility headers are mandatory;
- full mapping of every possible `mem_store` value;
- whether `RD` technically can be reused despite the WebUI always fetching a fresh one;
- exact firmware behavior for every possible unusual Unicode/emoji SMS;
- exact semantic name of login result code `5` beyond the fact that the WebUI treats it as not logged in.

For an implementation intended for this exact router, reproduce the verified WebUI behavior rather than relying on those unknowns.
