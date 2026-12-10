# 🎬 Suisui Drama Studio（穗穗短剧工坊）

AI 숏드라마 제작 스튜디오: 소설·아이디어 → 대본 재작성 → 캐릭터/장면/소품 추출 → 참고 이미지 → 스토리보드 분해 → 이미지/영상 생성 → 음성 → FFmpeg 완성.

오픈소스 AI 드라마 도구를 기반으로 **자산 잠금, 시리즈 바이블, 음성 시스템, 품질 검사 + 배치 오케스트레이션** 4개 층을 보강했고, 모델은 알리운 Bailian으로 통일했습니다(API Key 하나로 텍스트/이미지/영상/음성).

- 빠른 시작: `cd backend && npm install && npm run dev`(5680) / `cd frontend && npm install && npm run dev`(3014)
- 첫 설정: 설정 페이지의 "Bailian 빠른 설정"에 Bailian API Key를 붙여넣으면 4개 라인이 한 번에 설정됩니다.
- 아키텍처와 기능 맵: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/FEATURE-MAP.md](docs/FEATURE-MAP.md)
- 라이선스: **CC BY-NC-SA 4.0**(비상업. 상업적 사용은 원저작자의 서면 허가가 필요). 출처는 [NOTICE.md](NOTICE.md) 참조.
