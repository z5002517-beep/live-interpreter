# 🎙️ 실시간 다국어 통역 (Live Interpreter)

한국어로 말하면 **English · 中文 · 日本語 · Tiếng Việt · ภาษาไทย** 자막과 음성이 실시간으로 나오는 수업·세미나용 웹앱입니다.
최대 **300명 이상 동시 접속**을 무료 인프라만으로 받을 수 있게 설계했고, **Netlify**에 그대로 배포됩니다.

- 라이브: **https://live-interpreter-yonsei.netlify.app**
- 저장소: GitHub `z5002517-beep/live-interpreter` (public, `main`)
- Netlify: YONSEI 팀(`ojmbrt78@gmail.com`) 프로젝트 `live-interpreter-yonsei` — GitHub 저장소 `main`과 연결되어 push하면 자동 배포 (Build command `npm ci`, publish `public`, 설정은 `netlify.toml`)
- 증거: `screenshots/`(라이브 발표자·청중 화면), `samples/통역대본_예시_FNS8.txt`(실제 내려받은 대본)

### 이 저장소에 push 하는 방법 (작업 환경 메모)

이 작업 환경에는 `ssh` 클라이언트가 없다. 저장소에는 쓰기 가능한 deploy key(`pickle-deploy (live-interpreter push)`)가 등록되어 있고, `git config core.sshCommand`가 `python3 /workspace/.ssh/git_ssh_relay.py`(paramiko SSH 릴레이)를 가리킨다. 키 파일은 저장소 밖(`/workspace/.ssh/li_deploy_ed25519`)에 있고 GitHub Settings → Deploy keys에서 언제든 폐기할 수 있다. `@ojmbrt` 협업자 초대는 대기 상태다(수락되면 Pickle의 GitHub 연결로 직접 push 가능).

---

## 무엇을 할 수 있나요

**발표자 (스피커)**
- 방 코드(예: `K7M2`) + 발표자 PIN으로 방을 만들고, 청중용 링크·QR 코드를 바로 띄웁니다.
- 🎤 마이크로 한국어로 말하면 브라우저 음성 인식(Web Speech API, `ko-KR`)이 말씀을 문장 단위로 묶어 자동 전송합니다. (자동 전송 끄고 입력창에서 고쳐 보내기도 가능)
  - 안드로이드 크롬은 문장이 끝나기 전에도 `isFinal=true`로 누적된 접두어(`제일` → `제일 조선인에` → …)와 같은 문자열을 반복 방출합니다. 그래서 `app.js`는 최종 결과를 곧바로 보내지 않고 **문장 버퍼(`speechBuf`)**에 병합·중복 제거해 모은 뒤, 버퍼가 바뀌지 않고 1.8초 멈추거나(문장 종결 어미·문장부호로 끝나면 0.8초) 한 번에 번역·전송합니다. 대기 중에는 발표자 화면 `#interim`에 `… 듣고 있음: …`으로 보이고, 중지 버튼·인식 종료(`onend`) 때도 남은 문장을 한 번만 확정합니다. 마지막 전송과 같은 문장이 8초 안에 다시 들어오면 차단합니다(직접 입력 전송은 예외).
  - 회귀 테스트: `npm run test:speech` (`scripts/test-speech.mjs`, mock SpeechRecognition으로 2026-12-22 실제 대본의 38개 최종 결과를 재생 → 4개 완성 문장만 전송되는지 확인; playwright-core + chromium 필요).
- ⌨️ 마이크가 없는 환경에서도 텍스트 입력으로 전송할 수 있습니다.
- 번역 엔진 선택: **무료 모드**(기본, 키 불필요) / **Gemini API** / **OpenAI API**(5개국어를 한 번에 학술·세미나 문맥으로 번역, 실패 시 무료 모드 자동 전환 옵션).
- API 키는 **발표자 브라우저의 localStorage에만** 저장되고, 번역 요청 때 1회성으로 서버에 전달됩니다. 서버(Blobs)에는 저장하지 않으며 청중에게도 보이지 않습니다.
- 🙉 발표자 기기에서도 선택한 언어를 TTS로 들을 수 있는 토글(기본 꺼짐, 하울링 주의 안내).
- 💾 **전체 대본 저장(.txt)**: 한국어 원문 + 5개국어 번역을 시간순으로 정리한 `.txt` 파일을 내려받습니다. 수업 후 요약·정리용으로 그대로 넘길 수 있습니다.
- 🔍 QR 크게 보기(강의실 프로젝터용) · 링크 복사 · 방금 전송한 자막/자막 기록 보기.

**청중 (학생·참가자)**
- `https://<site>/?room=CODE` 링크 또는 QR 스캔 → 방 코드 입력(PIN 불필요) → 바로 입장.
- 6개 언어 선택: `한국어 원문`, `English`, `中文`, `日本語`, `Tiếng Việt`, `ภาษาไทย` + **원문 함께 보기** 토글.
- 강의실 뒤에서도 읽히는 고대비 큰 자막 + 이전 자막 히스토리(눌러서 다시 보기) + 다크/라이트 모드.
- 🔊 **음성 듣기(TTS)**: 버튼을 누르면(모바일 자동재생 정책상 첫 탭 필요) 현재 언어로 읽어 줍니다. 말하기 속도 0.8×~1.3×, 문장 큐잉, 밀리면 최신 문장으로 건너뛰기.
- 연결 상태 표시, 일시 끊김 시 자동 재연결(놓친 문장은 히스토리에서 메움).

---

## 구조 (300명 동시 접속을 위한 설계)

```
public/                     정적 프론트엔드 (한 장짜리 SPA, 의존성 없음 + vendored QR)
  index.html, styles.css, app.js, vendor/qrcode.js
netlify/
  functions/
    room.js       POST /api/room       방 개설/재입장 (PIN 해시 검증)
    translate.js  POST /api/translate  무료/Gemini/OpenAI 번역
    broadcast.js  POST /api/broadcast  문장 저장(seq 증가, item + latest 기록)
    history.js    GET/POST /api/history  청중 히스토리(공개, 3초 CDN 캐시) / 발표자 전체 대본(PIN)
    latest.js     GET /api/latest      엣지 실패 시 대체용
  edge-functions/
    stream.js     GET /api/stream      cache: "manual", Netlify-CDN-Cache-Control: s-maxage=1
  lib/
    common.js, translate-core.js
```

- **실시간 전파**: 청중 전원이 같은 URL `GET /api/stream?room=CODE`를 1초마다 폴링하고, 응답에는 항상 최신 문장(`seq`, `item`)만 담습니다. Edge Function에 `cache: "manual"` + `Netlify-CDN-Cache-Control: public, s-maxage=1`을 걸어 **CDN이 1초간 응답을 캐시**합니다. 캐시 적중은 Edge Function 호출로 세지 않으므로, 300명이 동시에 폴링해도 Blobs 읽기는 대략 초당 1회·엣지당 수준으로 줄어듭니다. 클라이언트는 `seq`를 로컬에서 비교하므로 `?since=` 같은 사용자별 커서를 URL에 넣지 않습니다(캐시 분산 방지).
- **저장**: Netlify Blobs (스토어 `live-interpreter`, **strong consistency**).
  - `meta:{room}` → `{ room, pinHash, createdAt }` (PIN은 SHA-256 해시)
  - `latest:{room}` → 최신 문장 `{ seq, ts, ko, translations, engine }`
  - `item:{room}:{seq}` → 문장별 불변 레코드(최대 1000개 범위까지 대본 조회)
- **번역(무료)**: `translate.googleapis.com/translate_a/single?client=gtx` 5개 언어 병렬 호출 → 실패한 언어는 `api.mymemory.translated.net`으로 자동 대체.
- **번역(API)**: Gemini(`gemini-2.5-flash` → `gemini-2.0-flash` 자동 대체, JSON 스키마 출력) 또는 OpenAI(`gpt-4o-mini`, JSON 모드). 실패 시 무료 모드 폴백(설정 가능).
- **인증**: 청중은 방 코드만으로 입장. 발표자 권한(방 개설·전송·전체 대본)은 PIN 해시로 보호. PIN 불일치 시 250ms 지연으로 무차별 대입을 늦춥니다.

---

## 사용법

### 발표자
1. 홈에서 **발표자로 시작** → 방 코드(자동 생성, 수정 가능)와 PIN(자동 채움, 수정 가능)을 확인하고 **방 개설하고 발표 시작**.
2. 상단 카드의 **링크 복사** 또는 **QR 크게 보기**로 청중에게 안내.
3. **🎤 마이크로 말하기**를 누르고 한국어로 말합니다. (Chrome·Edge·Safari 권장. 마이크 권한 허용 필요) 또는 입력창에 글을 쓰고 **전송**.
4. 필요하면 **⚙️ 번역 엔진 · 음성 설정**에서 Gemini/OpenAI 키를 넣거나, 발표자 음성 듣기를 켭니다.
5. 수업 후 **💾 전체 대본 저장 (.txt)** → 예: `통역대본_K7M2_20261222_1005.txt`.
6. **세션 종료**를 누르면 이 브라우저에서 로그아웃됩니다(방 데이터는 남음).

### 청중
1. `https://<site>/?room=CODE` 접속(또는 홈에서 방 코드 입력).
2. 언어 칩 선택 → 자막 확인. **원문 함께**를 켜면 한국어 원문이 함께 보입니다.
3. 🔊 **음성 듣기 켜기** → 귀에 꽂거나 스피커로 듣습니다. 속도 조절 가능.

### 대본(.txt) 형식

```
실시간 다국어 통역 대본
방 코드: K7M2
일시: 2026-12-22 10:00:05 ~ 11:03:40 (Asia/Seoul)
문장 수: 128
형식: 문장마다 한국어 원문(KO)과 5개 언어 번역(EN·ZH·JA·VI·TH)을 시간순으로 정리

================================================================

[1] 10:00:12 (시작 후 +00:07)
KO: 안녕하세요, 오늘 수업을 시작하겠습니다.
EN: Hello, let's begin today's class.
ZH: 大家好，我们开始今天的课程。
JA: こんにちは、今日の授業を始めます。
VI: Xin chào, chúng ta bắt đầu buổi học hôm nay.
TH: สวัสดีครับ วันนี้เราจะเริ่มเรียนกันเลย
...
```

- UTF-8(BOM) 저장이라 윈도우 메모장·한글에서도 한글이 깨지지 않습니다.
- 발표자 브라우저(`localStorage`, 최대 2000문장)에 저장되고, 서버에도 최근 1000문장이 있어 다른 기기에서 다시 열어도 복원됩니다.

---

## 로컬 개발 / 테스트

```bash
npm install
npm run test:translate   # 무료 번역 파이프라인 + /api/translate 핸들러 로컬 확인 (실제 네트워크 호출)
# 전체 스택 로컬 실행 (Netlify CLI, 로그인 필요):
npx netlify dev
```

- `netlify/functions/*`는 Netlify Functions v2(`export default (req) => Response`) 형식이고, `netlify/edge-functions/stream.js`는 Deno 런타임 Edge Function입니다.
- `@netlify/blobs`는 Netlify 런타임에서 siteID/토큰이 자동 주입됩니다.

## 알려진 한계
- 음성 인식(Web Speech API)은 Chrome·Edge·Safari만 지원하고, 한국어 인식은 브라우저 음성 서비스(인터넷)를 사용합니다. Firefox는 텍스트 입력만 됩니다.
- TTS 음성은 기기·브라우저의 음성 엔진에 따라 다릅니다. 일부 안드로이드 기기는 설정 → TTS에서 해당 언어 음성 데이터를 추가로 설치해야 합니다.
- 무료 번역(Google gtx/MyMemory)은 비공식 공개 엔드포인트라 품질·한도가 들쭉날쭉할 수 있습니다. 중요한 수업·세미나는 Gemini/OpenAI API 모드를 권장합니다. (2026-12-22 실측: Netlify 함수 출구 IP에서 Google gtx가 HTTP 429를 반환해 무료 모드는 MyMemory로 폴백 동작 — 품질은 준수하나 하루 글자 수 한도가 있습니다.)
- 방 데이터는 자동 삭제되지 않습니다(Blobs에 남음).
