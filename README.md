# 영상 빈틈 찾기

공공기관 영상의 자막과 화면해설이 접근성 기준에 맞게 들어갔는지 점검하고, 빠진 곳을 시간 단위로 알려 주는 웹서비스입니다.

- 서비스 소개: `index.html`
- 점검 도구: `app.html`
- 모든 분석은 사용자의 브라우저 안에서 이루어지며, 영상은 서버로 전송되지 않습니다.
- `sample/` 폴더에는 일부러 빈틈을 넣은 예시 영상과 정답표가 있습니다.

점검 결과는 수정·보완을 돕기 위한 참고 자료이며 웹 접근성 인증 심사를 대신하지 않습니다.

## 라이선스

이 저장소의 코드는 [MIT 라이선스](LICENSE)를 따릅니다.

## 함께 쓰는 것과 출처

| 구성 요소 | 쓰는 곳 | 라이선스 |
|---|---|---|
| [Tesseract.js](https://github.com/naptha/tesseract.js) 5.1.1 | 화면 글자 인식 (jsDelivr에서 불러옴) | Apache-2.0 |
| [IBM Plex Sans KR](https://github.com/IBM/plex) | 글꼴 (Google Fonts에서 불러옴) | SIL Open Font License 1.1 |
| [Transformers.js](https://github.com/huggingface/transformers.js) 3.0.2 | AI 음성 인식 실행 (실험 기능, jsDelivr에서 불러옴) | Apache-2.0 |
| [Whisper base](https://huggingface.co/onnx-community/whisper-base) (OpenAI) | AI 음성 인식 모델 (실험 기능, Hugging Face에서 내려받음) | MIT |

- 예시 영상(`sample/`)의 대사 음성은 Windows 기본 한국어 음성(Microsoft Heami)으로 합성했고, 화면은 직접 그렸습니다. 영상 속 "행복시청"과 연락처는 실제가 아닌 예시입니다.
