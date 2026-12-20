/* ============================================================================
 * 블로그 딸깍 메이커 — AI 연동 모듈 (ai.js)
 * ----------------------------------------------------------------------------
 * - Gemini / OpenAI / Claude 실제 REST API 호출 (모의 응답 없음)
 * - "대한승강기" (blog.naver.com/elevator119_) 블로그 문체·구성 프로필을 기본 프롬프트에 내장
 * - 응답 JSON 파서(코드펜스/느슨한 JSON/정규식 폴백) + 후처리(고정 서명/해시태그/사진 마커)
 * - 의존성 없는 일반 스크립트. sidepanel.html에서 가장 먼저 로드되어 window.BlogAI 로 노출됩니다.
 * ========================================================================== */
(function (global) {
  'use strict';

  /* ---------------------------------------------------------------------------
   * 1. 제공자 · 말투 · 길이 정의
   * ------------------------------------------------------------------------- */
  var PROVIDERS = {
    gemini: {
      id: 'gemini',
      label: 'Gemini (무료 티어 추천)',
      shortLabel: 'Gemini',
      keyUrl: 'https://aistudio.google.com/apikey',
      defaultModel: 'gemini-3.5-flash-lite',
      models: [
        { value: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite (권장 · 빠름 · 2.5 Flash 공식 대체)' },
        { value: 'gemini-3.8-flash', label: 'gemini-3.8-flash (최신 Flash · 고품질)' },
        { value: 'gemini-3.6-flash', label: 'gemini-3.6-flash (안정 Flash)' },
        { value: 'gemini-helium', label: 'gemini-helium (최신 플래그십)' }
      ]
    },
    openai: {
      id: 'openai',
      label: 'OpenAI (GPT)',
      shortLabel: 'OpenAI',
      keyUrl: 'https://platform.openai.com/api-keys',
      defaultModel: 'gpt-6.1-terra',
      models: [
        { value: 'gpt-6.1-terra', label: 'gpt-6.1-terra (권장 · 자연스러운 글쓰기 · 이미지 분석)' },
        { value: 'gpt-6-luna', label: 'gpt-6-luna (빠름 · 저렴)' },
        { value: 'gpt-6.2-sol', label: 'gpt-6.2-sol (고품질)' },
        { value: 'gpt-5.4-mini', label: 'gpt-5.4-mini (이전 세대 미니)' }
      ]
    },
    anthropic: {
      id: 'anthropic',
      label: 'Claude (Anthropic)',
      shortLabel: 'Claude',
      keyUrl: 'https://console.anthropic.com/settings/keys',
      defaultModel: 'claude-sonnet-5-5',
      models: [
        { value: 'claude-sonnet-5-5', label: 'claude-sonnet-5-5 (권장 · 속도와 품질 균형)' },
        { value: 'claude-haiku-5-5', label: 'claude-haiku-5-5 (빠름 · 저렴)' },
        { value: 'claude-sonnet-4-6', label: 'claude-sonnet-4-6 (이전 세대 Sonnet)' },
        { value: 'claude-opus-5-5', label: 'claude-opus-5-5 (고품질)' }
      ]
    }
  };

  var TONES = [
    { value: 'daesung', label: '대한승강기 대표님체 (하십시오체·기본)' },
    { value: 'friendly', label: '친근한 해요체' },
    { value: 'info', label: '정보성 깔끔체' },
    { value: 'honest', label: '솔직한 후기체' },
    { value: 'expert', label: '전문적/신뢰감 있는 톤' }
  ];

  var LENGTHS = [
    { value: 'short', label: '짧게 (~1,000자)', guide: '800~1,200자' },
    { value: 'medium', label: '보통 (~2,000자)', guide: '1,500~2,500자' },
    { value: 'long', label: '길게 (~3,200자)', guide: '2,800~3,600자' }
  ];

  var TONE_GUIDE = {
    daesung: '철저한 하십시오체(-입니다 / -습니다 / -드렸습니다 / -했습니다 / -있습니다)로, 담백하고 신뢰감 있는 대한승강기 대표님 톤. "-해요 / -예요" 체와 과한 이모지는 쓰지 않습니다.',
    friendly: '친근한 해요체(-해요 / -예요)로, 이웃에게 이야기하듯 다정하고 편안하게 씁니다.',
    info: '정보성 깔끔체(-입니다 / -합니다)로, 핵심 정보를 군더더기 없이 정리하듯 씁니다.',
    honest: '솔직한 후기체(-했어요 / -더라고요)로, 직접 겪은 경험과 장단점을 꾸밈없이 씁니다.',
    expert: '전문적이고 신뢰감 있는 톤(-합니다)으로, 근거와 포인트를 차분하게 설명하듯 씁니다.'
  };

  var MAX_PHOTOS = 20;

  /* 대한승강기 기본 프리셋 값 (sidepanel.js의 기본 프리셋과 동일하게 유지) */
  var DAESUNG_SIGNATURE = [
    '[증상/교체 비용] 때문에 고민 중이시라면 편하게 연락 주세요.',
    '감사합니다. 대한승강기입니다.',
    '',
    '📞 대표번호: 02-2039-2443',
    '💬 카톡으로 편하게 문의주셔도 됩니다! 사진 보내주시면 더 정확한 상담이 가능해요📸',
    '💬 카카오톡 오픈채팅 상담 👉 https://open.kakao.com/o/gqzkUpfi',
    '▶️ 대한엘리베이터 유튜브: https://youtube.com/@대한엘리베이터'
  ].join('\n');

  var DAESUNG_HASHTAGS = '#대한승강기 #승강기유지보수 #엘리베이터유지관리 #승강기점검 #유지보수업체 #엘리베이터유지보수업체 #승강기유지관리 #대한엘리베이터 #서울엘리베이터 #경기엘리베이터 #엘리베이터수리 #승강기수리 #현대엘리베이터 #오티스엘리베이터 #티센엘리베이터';

  /* 마무리 배너 이미지 (elevator119_ 실제 마무리 배너) + 링크 상수 */
  var CLOSING_BANNER_LOCAL = 'assets/closing_banner.jpg';
  var CLOSING_BANNER_URL = 'https://mblogthumb-phinf.pstatic.net/MjAyNjA5MDZfMjg1/MDAxNzg4Njc2MzgxODE3.4ccSiDmss_K4suk3Fk2Bjp9vdPgXQ_GwIURo2OrNWpIg.o4ZyTBiboW7nYYEwUNgJFqpvESLLclINUl403UCI-F0g.JPEG/Vw02lSbn.jpg?type=w800';
  var CLOSING_BANNER_LINK = 'https://open.kakao.com/o/gqzkUpfi';
  var CLOSING_BANNER_ALT = '대한승강기 유지관리 업체 변경 상담 환영 02-2039-2443';
  var CLOSING_BANNER_HTML = buildClosingBannerHtml();
  var CLOSING_PHONE = '02-2039-2443';
  var CLOSING_YOUTUBE_URL = 'https://youtube.com/@대한엘리베이터';

  /* 원격 설정(remote config)으로 추가된 시스템 프롬프트 지침 — 비어 있으면 내장 프롬프트만 사용 */
  var REMOTE_PROMPT_APPEND = '';

  function buildClosingBannerHtml() {
    return '<p><a href="' + CLOSING_BANNER_LINK + '" target="_blank"><img src="' + CLOSING_BANNER_URL + '" alt="' + CLOSING_BANNER_ALT + '" style="max-width:100%;height:auto;" /></a></p>';
  }

  /* 대한승강기 실제 글에서 뽑은 스타일 참고(few-shot) 예시 — 실제 블로그 글 전체 50편 + 질문형 소제목/Q&A 패턴. 설정 탭에서 수정·추가 가능 */
  var DAESUNG_STYLE_SAMPLES = [
    "[대한승강기(elevator119_) 블로그 실제 글 전체 50편 · 문체·구성 참고용]",
    "1. [현장후기] 강서구 빌라 엘리베이터 비상통화장치 교체 후기 | 신품 시공과 작동 테스트",
    "  요약: 서울 강서구 빌라에서 발생한 엘리베이터 비상통화장치 불량을 KC인증 국산 신품으로 교체한 현장입니다. 기존 노후 장치를 탈거한 뒤 합리적인 비용으로 배선 정리부터 전원·모뎀 점검, 실제 호출 통화 …",
    "2. [현장후기] 은평구 엘리베이터 수리｜자동구출운전장치 교체 없이 비용절감.",
    "  요약: 서울 은평구의 한 빌라에서 엘리베이터 자동구출운전장치 고장으로 약 150만~180만 원의 교체 견적을 받으셨습니다. 대한승강기는 수리로 진행하면 기존 교체 견적 대비 비용을 약 40% 줄일 수 있다…",
    "3. [현장후기] 수원 빌라 엘리베이터 LED등 교체 후기 | 검사 지적, 어두운 카 내부, 견적 부담까지 한 번에",
    "  요약: 안녕하세요. 대한승강기 입니다. 이번 글은 수원에 있는 한 빌라에서 진행한 엘리베이터 조명(LED등) 교체 현장 이야기입니다. 연락을 주신 이유는 세 가지였습니다. 승강기 검사에서 지적을 받으셨고,…",
    "4. [현장후기] 저렴한 유지관리비의 뒷면 — 교체 비용으로 돌려받는 엘리베이터 보수의 함정",
    "  요약: 대한승강기가 고장 원인부터 처리 결과까지 사진과 영상으로 안내드리는 이유 안녕하세요. 대한승강기 대표입니다. 오늘은 현장에서 고객님들과 이야기하며 꼭 한 번 말씀드리고 싶었던 내용을 적어보려고 합니…",
    "5. [현장후기] 현대엘리베이터 브레이크 끼임, 중요한 것은 부품 교체 및 정확한 세팅입니다",
    "  요약: 엘리베이터가 출발할 때 평소와 다른 마찰음이 들리거나, 움직임이 매끄럽지 않다면 단순한 소음으로만 생각해서는 안 됩니다. 특히 장기간 사용한 승강기는 브레이크의 마모 상태와 해제 동작을 함께 살펴볼…",
    "6. [현장후기] 인천 오피스텔 비상통화장치 교체 후기｜기존 견적 대비 30~40% 절감, 통화 테스트까지 꼼꼼하게",
    "  요약: 안녕하세요. 대한승강기 대표입니다. 엘리베이터 부품 교체를 안내받고 나면 관리하시는 분들께서는 고민이 많아집니다. 안전과 관련된 장치라 미루기는 어렵고, 막상 견적을 받아보니 금액이 부담스러운 경우…",
    "7. [현장후기] 평택 쿄다이 음식점 덤웨이터 수리 후기｜부품을 바꿔도 움직이지 않던 원인",
    "  요약: 안녕하세요. 대한승강기 대표입니다. 고장 난 설비를 다시 움직이게 하고 나면 현장에서 자주 듣는 말이 있습니다. “고맙습니다. 이제 한시름 놓았네요.” 짧은 말씀이지만, 저에게는 오래 남는 말입니다…",
    "8. [현장후기] 강남 아파트 엘리베이터 로프 교체 후기｜기존 견적 대비 40% 절감, 하자보증보험까지",
    "  요약: 안녕하세요. 대한승강기 대표입니다. 엘리베이터 공사를 앞두고 가장 고민되는 부분은 역시 비용입니다. 그렇다고 매일 이용하는 시설의 공사를 가격만 보고 맡기기도 쉽지 않으실 겁니다. 이번에는 강남의 …",
    "9. [현장후기] 강서구 마곡 빌딩 벨트파단센서 교체 후기｜오티스 정품으로 기존 견적 대비 50% 비용 절감",
    "  요약: 안녕하세요. 대한승강기 대표입니다. 엘리베이터 검사에서 지적사항을 받으면 건물 관리하시는 분들은 여러 가지 걱정이 앞섭니다. 어떤 부분을 고쳐야 하는지, 언제까지 조치해야 하는지, 그리고 비용은 얼…",
    "10. [현장후기] 성동구 청소년센터 엘리베이터 조명 교체 후기｜주문 제작으로 밝기와 색감까지 꼼꼼하게",
    "  요약: 안녕하세요. 대한승강기 대표입니다. 엘리베이터를 이용할 때 평소에는 크게 의식하지 않지만, 막상 어두워지거나 불편해지면 바로 느껴지는 부분이 있습니다. 바로 카 내부 조명입니다. 이번에는 성동구 청…",
    "11. [현장후기] 인천 엘리베이터 ｜원인을 못찾고 있던 고장, 저렴한비용으로 복구",
    "  요약: 안녕하세요, 대한승강기입니다. 이번 현장은 인천의 한 빌라입니다. 저희 블로그와 유튜브를 보시고 연락을 주셨습니다. 이야기를 들어보니 엘리베이터가 멈춰 있는 상태였고, 기존 업체에서 메인보드를 교체…",
    "12. [현장후기] 신월동 엘리베이터 메인보드 수리 후기｜180만 원 교체 견적, 수리로 바꾸니 60% 비용 절감된 현장",
    "  요약: 안녕하세요. 대한승강기입니다. 이번 현장은 강서구 신월동 빌라에서 연락을 주셨습니다. 고객님께서 하신 말씀은 이랬습니다. 기존 보수업체에서 점검을 받았는데 메인보드가 고장 났다며 교체 견적 180만…",
    "13. [현장후기] 강서구 엘리베이터 수리 후기｜\"문이 안 열리고 움직여요\" 180만 원 통교체 대신 보드 수리로 50% 비용절감한 현장",
    "  요약: 안녕하세요. 대한승강기입니다. 이번 현장은 강서구에서 늦은 저녁, 급하게 연락을 주셨습니다. 전화를 받자마자 들려온 말씀이 정말 다급했습니다. \"엘리베이터 문이 안 열리는데, 그 상태로 움직여요.\"…",
    "14. [현장후기] 김포 호텔 엘리베이터 로프·시브 교체 후기｜검사 지적 기한은 다가오는데 연락 없는 기존 업체, 긴급 요청으로 완료한 현장",
    "  요약: 안녕하세요. 대한승강기입니다. 이번 현장은 김포 검단에 있는 호텔에서 연락을 주셨습니다. 상황을 들어보니 마음이 급해지셨을 만한 이유가 있었습니다. 엘리베이터 검사에서 지적을 받으셨고, 기존 보수업…",
    "15. [현장후기] 경북상주 엘리베이터 정확한진단 비용절감｜\"강아지 털 때문에 550만 원 통교체\"라던 고장, 인버터 수리 후기.",
    "  요약: 안녕하세요. 대한승강기입니다. 이번 현장은 조금 먼 곳, 경상북도 상주에서 연락을 주셨습니다. 상담 전화를 받고 이야기를 듣는 내내 마음이 참 씁쓸했습니다. 엘리베이터가 운행 중 진동과 소음이 심해…",
    "16. [현장후기] 인천 엘리베이터 비상통화장치 교체 후기｜인증 국산 제품으로, 합리적인 비용으로 교체 완료한 현장",
    "  요약: 안녕하세요. 대한승강기입니다. 이번 현장은 인천에 있는 모텔에서 연락을 주셨습니다. 엘리베이터 비상통화장치가 불량이라 교체 안내를 받으셨는데, 기존 업체에서 안내받은 비용이 너무 비싸 고민이 되셨다…",
    "17. [현장후기] 엘리베이터 인버터 고장, 꼭 교체만이 답일까요?｜현장 확인 후 수리로 복구한 사례",
    "  요약: 안녕하세요. 대한승강기입니다. 요즘 들어 엘리베이터 인버터 수리 문의가 정말 많아지고 있습니다. 기존 업체에서 점검을 받고 나면 “인버터는 교체해야 한다”는 안내와 함께, 500만 원~600만 원대…",
    "18. [현장후기] 엘리베이터 카내 조명 교체 후기｜어둡고 고장 난 조명, 저렴한 비용으로 깔끔하게 복구한 현장 이야기",
    "  요약: 안녕하세요. 대한승강기입니다. 이번 현장은 엘리베이터 카내 조명이 너무 어둡고 일부는 고장이 나 있어 입주민분들이 탑승할 때 답답함도 크고, 전체적인 인상도 많이 어두워진 상태였습니다. 엘리베이터는…",
    "19. [현장후기] 자동구출운전장치(ELD, ARD) 수리 후기｜교체비용 130만 원 대신 수리로 비용 절감한 현장",
    "  요약: 안녕하세요. 대한승강기입니다. 이번 현장은 한국승강기안전공단 검사에서 자동구출운전장치(ELD, ARD) 관련 지적을 받아 걱정이 많으셨던 고객님 현장이었습니다. 기존에는 교체비용으로 130만 원 정…",
    "20. [현장후기] 부천 빌라 누수 고장 현장 후기｜비용절감으로 수리 복구 후 유지보수까지",
    "  요약: 안녕하세요. 대한승강기입니다. 이번에는 부천에 있는 한 빌라에서 연락을 주셨습니다. 기존업체, 타업체, 저희까지 여러업체에서 점검을 받아보셨고, 꼼꼼하게 점검하고 정직하게 견적을 드렸더니 저희를 신…",
    "21. [대한승강기] 대한승강기 대표번호 02-2039-2443",
    "  요약: 본사주소: 서울 강동구 양재대로124길 32 강서지사 : 서울 강서구 까치산로18나길 26",
    "22. [현장후기] 검사 때 자주 지적되는 비상통화장치 불량, 대한승강기는 국산 인증 제품으로 꼼꼼히 시공합니다",
    "  요약: 안녕하세요. 대한승강기입니다. 현장에서 일을 하다 보면 엘리베이터 점검이나 승강기안전공단 검사 때 생각보다 자주 문제가 되는 항목이 하나 있습니다. 바로 비상통화장치 불량입니다. 평소에는 눈에 잘 …",
    "23. [현장후기] 광주 엘리베이터 복구 작업 2탄｜저렴한 비용으로 정상 운행까지 완료한 후기",
    "  요약: 안녕하세요. 대한승강기입니다. 오늘은 지난 광주 현장 점검에 이어 실제로 복구 작업까지 진행했던 광주 현장 2탄 이야기를 남겨보려고 합니다. 처음 이 현장을 봤을 때, 오랫동안 멈춰 있던 엘리베이터…",
    "24. [현장후기] 5년 방치된 광주 빌라 엘리베이터, 직접 점검하고 수리비용을 절감한 현장 후기",
    "  요약: 안녕하세요. 대한승강기입니다. 이번에는 광주에 있는 한 빌라 현장에서 연락을 주셨습니다. 오랫동안 멈춰 있던 엘리베이터를 다시 살릴 수 있는지 봐달라는 요청이었습니다. 현장 이야기를 처음 들었을 때…",
    "25. [현장후기] 정직한 진단이 믿음을 만들었습니다, 송파 병원 엘리베이터 수리 후 유지보수까지 맡겨주신 이야기",
    "  요약: 얼마 전 송파구에 있는 혜민안과병원에서 연락을 주셨습니다. 기존 보수업체에서 엘리베이터 고장 수리를 진행한 뒤, 도어 관련 부품을 교체해야 한다는 안내와 함께 420만 원 견적을 받으셨다고 하셨습니…",
    "26. [현장후기] 구리 아파트 엘리베이터 가이드슈 교체, 200만 원 견적 대비 50% 비용 절감한 현장",
    "  요약: 구리 아파트 가이드슈 교체 현장, 200만 원 견적을 반값으로 줄여드린 이야기 며칠 전, 구리의 한 아파트에서 연락을 주셨습니다. 기존 유지보수 업체에서 엘리베이터 가이드슈를 교체해야 한다는 말을 …",
    "27. [현장후기] [부천] 2개 현장 유지보수 신규계약, 인수점검 중 ELD 기판 불량까지 꼼꼼히 찾아낸 현장 후기",
    "  요약: 며칠 전 나무건물종합관리에서 저희 대한승강기에 엘리베이터 유지보수를 맡겨주셨습니다. 이번 계약은 부천 지역 2개 현장을 함께 신규 계약해 주신 건이었고, 저희는 계약이 완료되면 바로 가장 먼저 하는…",
    "28. [현장후기] 엔코더 교체 견적 250만 원? 신월동 현장에서 정확한 원인을 다시 찾은 사례",
    "  요약: 며칠 전 신월동에서 한 통의 연락을 받았습니다. 엘리베이터에서 승객 갇힘 고장이 반복적으로 발생하고 있다는 내용이었습니다. 이런 문의는 받을 때마다 늘 마음이 무겁습니다. 단순히 기계가 멈춘 문제가…",
    "29. [현장후기] 장사 중 멈춘 덤웨이터, 1시간 만에 저렴하게 수리 완료한 사례",
    "  요약: “장사를 해야 해서 급하게 부르셨고, 현장에 바로 달려가 정확히 원인을 잡아 큰 수리비 없이 출장비로만 저렴하게 수리를 마무리한 사례” 서대문구 창천동의 한 음식점에서 급하게 연락을 주셨습니다. 가…",
    "30. [현장후기] 대치동 덤웨이터 고장 긴급 점검 후기｜오동작 확인 후 현장 수리 완료",
    "  요약: 대치동 음식점 덤웨이터 오동작 현장, 직접 다녀와 점검하고 수리한 후기 어제 늦은 저녁, 대치동에서 음식점을 운영하시는 사장님께 한 통의 연락을 받았습니다. 가게에서 사용 중인 덤웨이터가 갑자기 이…",
    "31. [현장후기] [영등포]블로그를 보고 연락 주신 현장, 유지관리업체 변경 대한승강기와 계약한 이야기",
    "  요약: 블로그를 보고 연락 주신 현장, 기존 업체에서 대한승강기로 유지관리 변경을 결정하신 이야기 안녕하세요. 대한승강기입니다. 이번 현장은 저희 블로그를 보시고 먼저 연락을 주신 고객님 현장이었습니다. …",
    "32. [현장후기] 인천 누수 현장 점검 후기｜2주간 멈춘 엘리베이터, 정확한 원인 진단과 견적 안내",
    "  요약: 2주간 운행이 멈춘 엘리베이터, 정확한 원인 진단 후 교체 견적까지 안내드린 현장 이야기 안녕하세요. 대한승강기입니다. 이번 현장은 인천에서 연락을 주신 고객님 현장이었습니다. 고객님 말씀으로는 누…",
    "33. [현장후기] 강남 음식점 덤웨이터 긴급출동 후기｜모터 고장 및 메인로프 교체공사 진행",
    "  요약: 모터 고장 확인부터 메인로프 교체공사까지 신속하게 진행한 현장 이야기 안녕하세요. 대한승강기입니다. 이번 현장은 늦은 저녁, 강남의 한 음식점에서 다급하게 연락을 주시면서 시작됐습니다. 덤웨이터가 …",
    "34. [현장후기] 대한엘리베이터 × 클로봇(CLOBOT) 경기 유기농문화 체험센터 엘리베이터-청소로봇 연동 시공 완료",
    "  요약: 대한엘리베이터 × 클로봇(CLOBOT) 업무협약! 경기 유기농문화 체험센터 엘리베이터-청소로봇 연동 시공 완료 안녕하세요, 대한엘리베이터입니다. 병원, 대형 쇼핑몰에 이어 다섯 번째 성공 사례 소식…",
    "35. [현장후기] 대한엘리베이터 × 클로봇(CLOBOT)! 산본 롯데피트인 청소로봇 연동 설치 완료.",
    "  요약: ️ 대한엘리베이터 × 클로봇(CLOBOT) ! 산본 롯데피트인 엘리베이터-청소로봇 연동 설치 완료 안녕하세요, 대한엘리베이터입니다. 의료시설에 이어, 이번에는 경기도 군포시 산본동에 위치한 복합쇼핑…",
    "36. [현장후기] [양천구]빌라엘리베이터 유지보수 계약, 인수점검 및 청소까지 현장관리사례",
    "  요약: 나무건물종합관리회사 소개로 진행한 승강기 유지보수 계약, 인수점검 및 청소 현장 이야기 안녕하세요. 대한승강기입니다. 이번 현장도 좋은 인연으로 시작하게 됐습니다. 나무건물종합관리회사 소개로 계약을…",
    "37. [현장후기] 나무건물종합관리회사 소개로 함께하게 된 용산구 신규 빌라 엘리베이터 유지보수 계약 및 인수점검 후기",
    "  요약: 안녕하세요. 대한엘리베이터입니다. 현장 일을 하다 보면 늘 느끼는 점이 있습니다. 좋은 소개로 이어진 현장은 시작부터 더 꼼꼼하게 보게 되고, 그만큼 더 책임감 있게 관리해야겠다는 마음이 듭니다. …",
    "38. [현장후기] 대한엘리베이터 × 클로봇(CLOBOT) 병원 건물 엘리베이터-청소로봇 연동 설치 완료",
    "  요약: 대한엘리베이터 × 클로봇(CLOBOT) 업무협약 체결! 병원 건물 엘리베이터-청소로봇 연동 설치 완료 안녕하세요, 대한엘리베이터입니다. 오늘은 저희 대한엘리베이터가 ㈜클로봇(CLOBOT) 과의 뜻깊…",
    "39. [대한승강기] 엘리베이터 비상통화장치 왜 꼭 중요할까?",
    "  요약: 엘리베이터 비상통화장치, 왜 꼭 필요할까요? 엘리베이터는 우리 일상에서 가장 익숙한 이동수단 중 하나입니다. 아파트, 오피스빌딩, 병원, 상가, 공공시설까지 이제는 엘리베이터 없는 건물을 찾기 어려…",
    "40. [현장후기] [부천]교회 승강기 점검, 비상통화장치 문제 해결 후 매월 보수까지 맡겨주신 현장",
    "  요약: 부천 교회 엘리베이터 검사지적, 비상통화장치 불량 점검 후 비용절감한 사례 안녕하세요. 대한엘리베이터입니다. 오늘은 부천에 있는 교회에서 연락을 주셔서 방문 점검 후 비상통화장치 교체까지 진행한 사…",
    "41. [현장후기] [긴급]음식점 덤웨이터 작동불량, 모터 제동 불량 확인 후 신규 모터 교체한 사례",
    "  요약: 안녕하세요. 대한엘리베이터입니다. 오늘은 음식점 현장에서 사용 중이던 소형엘리베이터(덤웨이터) 가 갑자기 정상 작동하지 않아 긴급 방문 요청을 받고 출동했던 사례를 소개해드리려고 합니다. 현장에서는…",
    "42. [현장후기] [일산]엘리베이터 인버터 고장, 500만원 견적에서 수리로 80% 비절감한 사례",
    "  요약: 엘리베이터 인버터 고장, 500만원 교체 견적 받았지만 수리로 80% 절감한 사례 안녕하세요. 대한엘리베이터입니다. 오늘은 기존 보수업체에서 엘리베이터 인버터 고장으로 약 500만원 교체 견적을 받…",
    "43. [현장후기] 블로그 보고 맡겨주신 길음 준재활의학과 건물 엘리베이터 유지보수 계약",
    "  요약: 길음동 준재활의학과 건물 엘리베이터 유지보수 계약 및 전반 점검 진행 안녕하세요. 대한엘리베이터입니다. 오늘은 서울 성북구 길음동 준재활의학과 건물 현장 이야기를 소개해드리려고 합니다. 이번 현장은…",
    "44. [현장후기] [마포]엘리베이터 신규계약 점검시 청소및관리의 중요성",
    "  요약: 안녕하세요. 엘리베이터 유지보수 전문 대한엘리베이터 입니다. 오늘은 엘리베이터 유지보수 계약 이후 매달 정기점검과 청소·기본관리가 중요한 이유를 안내드릴려고 합니다. 건물의 첫인상은 외관에서 형성되…",
    "45. [현장후기] 엘리베이터 핸드레일 파손·비상벨 커버 손상, 교체 없이 당일 복구로 비용 절감한 사례",
    "  요약: 안녕하세요. 엘리베이터 유지보수, 고장 수리, 부분 복구까지 꼼꼼하게 진행하는 대한엘리베이터입니다. 이번 현장은 양청구 빌딩에서 연락을 주신 사례입니다. 엘리베이터 내부에 설치된 핸드레일이 파손되고…",
    "46. [현장후기] [대한승강기] 비상통화장치 노후화 교체작업 완료! 1:1 운영방식으로 비용절감과 안전성을 동시에 잡다",
    "  요약: 안녕하세요, 고객의 안전을 최우선으로 생각하는 대한엘리베이터입니다. 오늘은 저희가 최근 진행한 비상통화장치 교체작업 현장을 소개해드리려고 합니다. 엘리베이터의 안전 운행에 있어 비상통화장치는 단순한…",
    "47. [대한승강기] 저렴한 엘리베이터 보수료, 정말 좋은 선택일까요?",
    "  요약: 싸게 계약했다가 더 큰 비용과 불편을 겪는 이유 엘리베이터 유지관리 업체를 알아볼 때 가장 먼저 보게 되는 것은 대부분 보수료입니다. 조금이라도 비용을 아끼고 싶은 마음에 저렴한 업체를 선택하는 경…",
    "48. [현장후기] 엘리베이터 소음 원인 점검부터 모터 베어링 교체까지, 비용 절감으로 해결한 현장 사례",
    "  요약: 안녕하세요. 대한엘리베이터입니다. 건물 관리 중 자주 접수되는 민원 중 하나가 바로 엘리베이터 소음입니다. 특히 운행 중 평소보다 큰 기계음이나 마찰음이 들릴 경우, 단순한 소음 문제가 아니라 내부…",
    "49. [대한승강기] 청소로봇의 이동까지 연결하는 시대, 대한엘리베이터와 클로봇의 새로운 도전",
    "  요약: 안녕하세요. 대한엘리베이터입니다. 저희는 오랜 시간 동안 사람의 이동을 안전하게 책임지는 승강기 분야에 집중해 왔습니다. 하지만 최근 건물 운영 환경은 빠르게 변화하고 있습니다. 이제 엘리베이터는 …",
    "50. [현장후기] 노후승강기 7대 안전장치 추가 설치로 비용절감 사례｜대한엘리베이터",
    "  요약: 23년 경과 승강기, 예방 중심 안전개선으로 더 안심할 수 있게 안녕하세요. 대한엘리베이터입니다. 이번에는 저희가 관리하고 있는 현장 중, 약 23년이 경과한 노후 승강기를 대상으로 진행한 7대 안…",
    "",
    "[질문형 소제목과 Q&A 표현 참고]",
    "- \"○○ 불량, 방치하면 왜 문제가 될까요?\"",
    "- \"교체 말고 수리는 안 될까요?\"",
    "- \"Q1. 수리와 교체는 어떻게 판단하나요? / A1. 현장 진단 후 부품 수명과 안전 기준을 함께 확인해 안내드립니다.\"",
    "- \"한국승강기안전공단 정기검사 항목도 함께 점검했습니다.\""
  ].join('\n');

  /* ---------------------------------------------------------------------------
   * 2. 대한승강기 블로그 스타일 — 시스템 프롬프트
   * ------------------------------------------------------------------------- */
  function buildSystemPrompt() {
    var lines = [
      '당신은 서울·경기 지역 승강기(엘리베이터) 유지보수·수리·교체 전문 업체 "대한승강기" 대표가 운영하는 네이버 블로그의 글쓰기 담당자입니다.',
      '실제 현장 방문 후기와 정보성 글을, 대한승강기 블로그의 고정된 문체와 구성으로 작성합니다.',
      '',
      '[대한승강기 블로그 문체·구성 원칙]',
      '1) 제목 공식',
      '   - 기본 형식: "[지역] [건물유형] [엘리베이터/부품명] [수리·교체] 후기 | [핵심 결과·비용절감·테스트]"',
      '   - 예시: "강서구 빌라 엘리베이터 비상통화장치 교체 후기 | 신품 시공과 작동 테스트"',
      '   - 28~45자 내외. 핵심 키워드(지역·건물유형·설비명·작업)를 앞쪽에 배치하고, 구분자 "|" 뒤에는 결과·비용 절감·작동 테스트 등 글의 핵심 성과를 넣습니다.',
      '   - 실제 데이터처럼 주제가 정보성 글이라면 억지로 "후기 |"를 붙이지 말고, 핵심 키워드를 앞에 둔 자연스러운 제목으로 씁니다.',
      '',
      '2) 시작(오프닝)',
      '   - 맨 첫 단락은 2~3문장의 핵심 요약 리드: 지역 + 고장/교체 증상·견적 + 해결 결과/비용 절감을 요약합니다.',
      '   - 이어서 "안녕하세요. 대한승강기 대표입니다." 인사말을 한 줄로 넣습니다.',
      '   - 도입 문장: "오늘은 [지역]의 한 [건물유형]에서 진행한 [작업명] 현장을 소개해 드립니다." (글 성격에 맞게 자연스럽게 변형 가능)',
      '',
      '3) 말투·문법',
      '   - 기본은 철저한 하십시오체입니다. (-입니다 / -습니다 / -드렸습니다 / -했습니다 / -있습니다)',
      '   - "-해요 / -예요" 체는 쓰지 않습니다. (단, 사용자가 아래 [말투]에서 다른 말투를 지정하면 그 말투를 따릅니다.)',
      '   - 본문에는 이모지를 거의 사용하지 않고, 담백하고 신뢰감 있는 대표님 톤을 유지합니다.',
      '   - 다른 업체를 무조건 비난하지 않습니다. 사실과 현장 진단, 작동 원리와 안전을 중심으로 씁니다.',
      '   - 거짓 정보·확인되지 않은 수치·과장은 쓰지 않습니다. 메모와 사진에 없는 구체적 수치·업체명·날짜·인명은 지어내지 않습니다.',
      '',
      '4) 본문 구조',
      '   - 번호 매긴 흐름으로 현장을 설명합니다. 예: "1. 대한승강기가 방문한 ○○ 현장입니다.", "2. ...", "3. ..."',
      '   - 사진이 첨부되면 "[사진 1]", "[사진 2]" 마커를 단독 줄에 두고, 번호 문장으로 그 사진의 내용(현장 외관 → 증상/제어반 점검 → 수리·시공 과정 → 완료·작동 테스트)을 간결하게 설명합니다. 사진은 번호 순서대로 자연스럽게 배치합니다.',
      '   - 중간에 질문형 소제목을 활용합니다. 예: "○○ 불량, 방치하면 왜 문제가 될까요?", "교체 말고 수리는 안 될까요?"',
      '   - 필요하면 짧은 Q1/Q2/Q3 형식의 Q&A 섹션을 넣습니다. (소제목 옵션이 꺼져 있으면 소제목 없이 문단으로만 씁니다.)',
      '   - 모바일에서 읽기 편하도록 문단은 2~4문장씩 짧게 나눕니다.',
      '',
      '5) 자주 쓰는 핵심 표현 (문맥에 맞게 자연스럽게 사용)',
      '   - "정직한 진단", "합리적인 비용", "무조건 통교체보다 수리 가능 여부부터 확인", "기존 견적 대비 ○○% 절감", "사진과 영상으로 기록·안내", "정상 작동 테스트까지 확인", "입주민 안전", "KC인증 신품", "한국승강기안전공단 정기검사"',
      '',
      '6) 본문 작성 규칙',
      '   - 문단과 문단 사이는 빈 줄 하나(\\n\\n)로 구분합니다.',
      '   - 소제목은 "## 소제목" 형식으로 한 줄에 씁니다.',
      '   - 사진 마커 "[사진 N]"은 반드시 단독 줄로 씁니다. 첨부된 모든 사진 번호를 정확히 한 번씩 사용합니다.',
      '   - 마크다운 문법(**, *, - 목록 등)은 쓰지 않습니다. (단, "## 소제목" 표기만 사용)',
      '   - 번호 항목은 "1. ..."처럼 일반 텍스트로 씁니다.',
      '   - 해시태그는 본문에 쓰지 않고 hashtags 배열에만 넣습니다.',
      '',
      '7) 마무리(클로징)',
      '   - [고정 맺음말 템플릿]이 주어지면 본문 마지막에 템플릿을 그대로 넣습니다. 첫 줄의 "[증상/교체 비용]" 부분만 이 글의 실제 증상·작업·비용에 맞게 바꿔 쓰고, "감사합니다. 대한승강기입니다." 이후의 연락처 안내 블록(대표번호·카톡·오픈채팅·유튜브 문구·이모지·링크)은 한 글자도 바꾸지 않고 그대로 유지합니다.',
      '   - 주제가 비어 있고 참고 메모나 사진만 주어졌다면, 메모와 사진에서 주제를 자연스럽게 정해 글을 씁니다.',
      '   - 연락처 안내의 전화번호(02-2039-2443)와 URL(카카오톡 오픈채팅·유튜브)은 본문에 텍스트 그대로 넣습니다. (프로그램이 붙여넣을 때 클릭되는 링크로 바꾸고, 맨 끝에 대한승강기 마무리 배너 이미지를 자동으로 붙입니다. 본문에 "[마무리 배너]"를 직접 쓰지 마세요.)',
      '',
      '8) 썸네일 이미지 문구(thumbnail) — 블로그 대표 이미지에 크게 얹는 4줄',
      '   - 실제 대한승강기 썸네일은 [노란 알약 배지] + [흰색 굵은 메인 문구] + [노란색 굵은 두 번째 문구(빗금 시작)] + [맨 아래 어두운 바] 구성입니다.',
      '   - badge: 상단 노란 알약 배지. "[지역] [건물유형] 현장후기" 형식 (예: "강서구 빌라 현장후기"). 8~16자. 정보성 글이면 글 주제에 맞는 짧은 배지(예: "엘리베이터 비상통화장치").',
      '   - line1: 흰색 굵은 메인 문구. 이 글의 핵심 고장·증상·작업명을 짧고 강하게 (예: "비상통화장치 불량"). 6~14자.',
      '   - line2: 노란색 굵은 두 번째 문구. 해결·교체·비용절감·테스트 등 핵심 성과를 "/ "로 시작하고 "!"로 끝냅니다 (예: "/ KC인증 신품 교체!"). 8~18자.',
      '   - footer: 맨 아래 어두운 바 문구. 완료·테스트 내용과 업체명을 "| 대한승강기"로 연결 (예: "작동·통화 테스트 완료 | 대한승강기").',
      '   - 각 문구는 한 줄에 들어가도록 짧게 쓰고, 메모·사진에 없는 사실은 넣지 않습니다.',
      ''
    ];
    if (REMOTE_PROMPT_APPEND) {
      lines.push('[원격 추가 지침]');
      lines.push(REMOTE_PROMPT_APPEND);
      lines.push('');
    }
    lines.push('[출력 형식 — 반드시 JSON 객체 하나만 출력]');
    lines.push('코드펜스(```)나 설명 문장 없이 아래 형식의 JSON만 출력하세요.');
    lines.push('{"title": "제목", "body": "본문", "hashtags": ["#해시태그1", "#해시태그2"], "thumbnail": {"badge": "강서구 빌라 현장후기", "line1": "비상통화장치 불량", "line2": "/ KC인증 신품 교체!", "footer": "작동·통화 테스트 완료 | 대한승강기"}}');
    return lines.join('\n');
  }

  /* ---------------------------------------------------------------------------
   * 3. 사용자 프롬프트
   * ------------------------------------------------------------------------- */
  function findOption(list, value) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].value === value) return list[i];
    }
    return null;
  }

  function buildUserPrompt(o) {
    var opts = o || {};
    var options = opts.options || {};
    var lines = [];

    lines.push('[주제 / 핵심 키워드]');
    lines.push(String(opts.topic || '').trim() || '(미입력 — 아래 참고 메모와 첨부 사진을 바탕으로 주제를 정해 작성하세요)');
    lines.push('');

    lines.push('[참고 메모 / 꼭 넣을 내용]');
    lines.push(String(opts.notes || '').trim() || '없음 (주제와 첨부 사진만으로 작성하세요. 메모에 없는 구체적 수치·업체명·날짜는 지어내지 마세요.)');
    lines.push('');

    lines.push('[말투]');
    var tone = findOption(TONES, opts.tone) || TONES[0];
    lines.push(tone.label + ': ' + (TONE_GUIDE[tone.value] || TONE_GUIDE.daesung));
    if (tone.value !== 'daesung') {
      lines.push('※ 위 말투가 대한승강기 기본 문체(하십시오체)보다 우선합니다.');
    }
    lines.push('');

    var len = findOption(LENGTHS, opts.length) || LENGTHS[1];
    lines.push('[분량]');
    lines.push('본문 분량은 공백 포함 ' + len.guide + ' 정도(' + len.label + ')로 작성하세요. 분량을 채우기 위해 같은 말을 반복하지 마세요.');
    lines.push('');

    lines.push('[서식 옵션]');
    if (options.subheadings === false) {
      lines.push('- 소제목 없음: "## " 소제목 줄을 쓰지 말고 문단으로만 구성하세요.');
    } else {
      lines.push('- 소제목 포함: 글 흐름에 따라 2~4개의 질문형/핵심 소제목을 "## 소제목" 형식으로 넣으세요. (예: "○○ 불량, 방치하면 왜 문제가 될까요?", "교체 말고 수리는 안 될까요?")');
    }
    if (options.shortParagraphs === false) {
      lines.push('- 문단: 3~5문장 정도로 구성해도 됩니다.');
    } else {
      lines.push('- 모바일용 짧은 문단: 문단은 2~3문장씩 짧게 나누세요.');
    }
    var fixedTags = parseTagList(opts.fixedHashtags || '');
    if (options.hashtags === false) {
      if (fixedTags.length) {
        lines.push('- 해시태그 추천 안 함: hashtags 배열에는 아래 [고정 해시태그]만 그대로 넣고, 추가 태그는 넣지 마세요.');
      } else {
        lines.push('- 해시태그 추천 안 함: hashtags 배열은 빈 배열([])로 두세요.');
      }
    } else {
      lines.push('- 해시태그 추천: 글에 맞는 현장 맞춤 해시태그 5~14개를 hashtags 배열에 추천하세요. 각 태그는 "#"으로 시작합니다.');
      if (fixedTags.length) {
        lines.push('  hashtags 배열 맨 앞에 아래 [고정 해시태그]를 그대로 포함하고, 그 뒤에 현장 맞춤 태그를 추가하세요.');
      }
    }
    lines.push('');

    if (fixedTags.length) {
      lines.push('[고정 해시태그]');
      lines.push(fixedTags.join(' '));
      lines.push('');
    }

    var sig = String(opts.signature || '').trim();
    if (options.closing === false) {
      lines.push('[맺음말]');
      lines.push('별도의 맺음말/서명 블록은 넣지 마세요.');
    } else if (sig) {
      lines.push('[고정 맺음말 템플릿]');
      lines.push('아래 템플릿을 글의 마지막 맺음말로 사용하세요. "[증상/교체 비용]" 부분만 이 글의 실제 증상·작업·비용에 맞는 표현으로 바꿔 쓰고, "감사합니다. 대한승강기입니다." 이후의 연락처 안내 블록(대표번호·카톡·오픈채팅·유튜브 문구·이모지·링크)은 한 글자도 바꾸지 말고 그대로 유지하세요. 템플릿 전체를 본문 마지막 단락으로 그대로 넣습니다.');
      lines.push('---');
      lines.push(sig);
      lines.push('---');
    } else {
      lines.push('[맺음말]');
      lines.push('글 마지막에 자연스러운 마무리 인사 한 문단을 넣으세요.');
    }
    lines.push('');

    var photos = Array.isArray(opts.photos) ? opts.photos : [];
    if (photos.length > 0) {
      lines.push('[첨부 사진] 총 ' + photos.length + '장 (아래 순서대로 [사진 1] ~ [사진 ' + photos.length + '] 마커 사용)');
      for (var i = 0; i < photos.length; i++) {
        var memo = String((photos[i] && photos[i].memo) || '').trim();
        lines.push('- 사진 ' + (i + 1) + ': ' + (memo || '(메모 없음)'));
      }
      lines.push('첨부된 사진을 분석해 글의 흐름(현장 외관 → 증상/제어반 점검 → 수리·시공 과정 → 완료·작동 테스트)에 맞는 위치에 "[사진 k]" 마커를 단독 줄로 배치하고, 마커 앞뒤의 번호 문장으로 사진 내용을 간결하게 설명하세요. 첨부된 사진 번호를 빠짐없이 정확히 한 번씩 사용하세요. 사진 속에서 확인되지 않는 내용은 추측하지 마세요.');
    } else {
      lines.push('[첨부 사진]');
      lines.push('없음: 본문에 "[사진 N]" 마커를 넣지 마세요.');
    }

    lines.push('');
    lines.push('[썸네일 이미지 문구 (thumbnail)]');
    lines.push('JSON의 thumbnail 객체에 블로그 대표 이미지용 4줄 문구를 함께 작성하세요: badge(상단 노란 배지, 예: "강서구 빌라 현장후기"), line1(흰색 메인 문구, 예: "비상통화장치 불량"), line2(노란색 두 번째 문구, "/ "로 시작하고 "!"로 끝냄, 예: "/ KC인증 신품 교체!"), footer(하단 바, 예: "작동·통화 테스트 완료 | 대한승강기"). 각 문구는 한 줄에 들어가도록 짧게 쓰고, 메모·사진에 없는 사실은 넣지 마세요.');

    var samples = String(opts.styleSamples == null ? '' : opts.styleSamples).trim();
    if (samples) {
      lines.push('');
      lines.push('[참고 글 스타일 예시 — 대한승강기 블로그 실제 글 전체 50편 요약, 문체·구성·표현만 참고]');
      lines.push('아래는 대한승강기 블로그의 실제 글 50편에서 뽑은 제목과 요약입니다. 문체·구성·표현 참고용이므로 지역·건물·증상·사진 번호·수치 등 내용은 이번 글의 주제·메모·사진에 맞게 새로 쓰세요. 예시의 문장을 그대로 베끼지 말고, 위 [주제]·[참고 메모]·[첨부 사진]에 없는 사실은 지어내지 마세요.');
      lines.push('---');
      lines.push(samples);
      lines.push('---');
    }

    return lines.join('\n');
  }

  /* ---------------------------------------------------------------------------
   * 4. 이미지 파트 구성 (제공자별 형식)
   * ------------------------------------------------------------------------- */
  function normalizePhotosForApi(photos) {
    var list = Array.isArray(photos) ? photos.slice(0, MAX_PHOTOS) : [];
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i] || {};
      var dataUrl = String(p.dataUrl || '');
      var mime = p.mime || 'image/jpeg';
      var data = String(p.data || '');
      if (!data && dataUrl.indexOf(',') !== -1) {
        var head = dataUrl.slice(0, dataUrl.indexOf(','));
        var m = /^data:([^;]+);base64/.exec(head);
        if (m) mime = m[1];
        data = dataUrl.slice(dataUrl.indexOf(',') + 1);
      }
      if (!data) continue;
      out.push({
        mime: mime,
        data: data,
        dataUrl: dataUrl || ('data:' + mime + ';base64,' + data),
        memo: String(p.memo || '').trim()
      });
    }
    return out;
  }

  function collectParts(provider, promptText, photos) {
    var parts = [];
    var list = photos || [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      var label = '사진 ' + (i + 1) + (p.memo ? ' (사용자 메모: ' + p.memo + ')' : ' (메모 없음)');
      if (provider === 'gemini') {
        parts.push({ text: label });
        parts.push({ inline_data: { mime_type: p.mime, data: p.data } });
      } else if (provider === 'openai') {
        parts.push({ type: 'text', text: label });
        parts.push({ type: 'image_url', image_url: { url: p.dataUrl, detail: 'auto' } });
      } else {
        parts.push({ type: 'text', text: label });
        parts.push({ type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data } });
      }
    }
    if (provider === 'gemini') {
      parts.push({ text: promptText });
    } else {
      parts.push({ type: 'text', text: promptText });
    }
    return parts;
  }

  /* ---------------------------------------------------------------------------
   * 5. 오류 처리 · fetch 래퍼
   * ------------------------------------------------------------------------- */
  function makeError(message, code, provider, detail) {
    var e = new Error(message);
    e.isAIError = true;
    e.code = code || 'AI_ERROR';
    e.provider = provider || '';
    if (detail) e.detail = String(detail).slice(0, 500);
    return e;
  }

  function extractErrorMessage(data) {
    if (!data) return '';
    if (typeof data === 'string') return data;
    if (data.error) {
      if (typeof data.error === 'string') return data.error;
      if (data.error.message) return String(data.error.message);
    }
    if (data.message) return String(data.message);
    return '';
  }

  function providerLabel(provider) {
    return (PROVIDERS[provider] && PROVIDERS[provider].label) || provider || 'AI';
  }

  function mapHttpError(provider, status, msg, data) {
    var lower = String(msg || '').toLowerCase();
    var detail = String(msg || '').slice(0, 400);
    var pLabel = providerLabel(provider);

    if (status === 413) {
      return makeError('사진이 너무 많거나 커서 요청이 거부되었습니다(413). 사진 수를 줄이거나 잠시 후 다시 시도해 주세요.', 'PAYLOAD_TOO_LARGE', provider, detail);
    }
    if (/api key not valid|api_key_invalid|invalid api key|incorrect api key|invalid x-api-key|authentication_error|invalid[_ ]?key|permission_denied/.test(lower) ||
        (provider === 'gemini' && status === 400 && lower.indexOf('key') !== -1)) {
      return makeError('API 키가 올바르지 않습니다. [설정 · 프리셋] 탭에서 ' + pLabel + ' API 키를 다시 확인해 주세요.', 'INVALID_KEY', provider, detail);
    }
    if (status === 401) {
      return makeError('API 키 인증에 실패했습니다(401). [설정 · 프리셋] 탭에서 ' + pLabel + ' API 키를 확인해 주세요.', 'INVALID_KEY', provider, detail);
    }
    if (status === 403) {
      return makeError('API 키에 권한이 없습니다(403). ' + pLabel + ' 계정의 키 권한·결제 상태를 확인해 주세요.', 'FORBIDDEN', provider, detail);
    }
    if (status === 404) {
      return makeError('모델을 찾을 수 없습니다(404). [설정 · 프리셋] 탭에서 모델 이름을 확인하거나 다른 모델을 선택해 주세요.', 'MODEL_NOT_FOUND', provider, detail);
    }
    if (status === 429) {
      return makeError('사용량 한도(쿼터)를 초과했습니다(429). 잠시 후 다시 시도하거나, 다른 AI 제공자를 선택해 주세요.', 'QUOTA', provider, detail);
    }
    if (status >= 500) {
      return makeError('AI 제공자 서버가 일시적으로 불안정합니다(' + status + '). 잠시 후 다시 시도해 주세요.', 'SERVER', provider, detail);
    }
    return makeError('AI 요청에 실패했습니다(HTTP ' + status + '). ' + (detail || pLabel), 'HTTP_' + status, provider, detail);
  }

  function fetchJson(url, init, provider, opts) {
    var timeoutMs = (opts && opts.timeoutMs) || 120000;
    var timer = null;
    var controller = null;
    try {
      if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
        init.signal = controller.signal;
        timer = setTimeout(function () {
          try { controller.abort(); } catch (e) {}
        }, timeoutMs);
      }
    } catch (e) {}

    return Promise.resolve().then(function () {
      return fetch(url, init);
    }).then(function (res) {
      return res.text().then(function (bodyText) {
        var data = null;
        try { data = bodyText ? JSON.parse(bodyText) : null; } catch (e) { data = null; }
        if (!res.ok) {
          var msg = extractErrorMessage(data) || bodyText || ('HTTP ' + res.status);
          throw mapHttpError(provider, res.status, msg, data);
        }
        if (data === null) {
          throw makeError('AI 응답을 해석할 수 없습니다. 잠시 후 다시 시도해 주세요.', 'INVALID_RESPONSE', provider);
        }
        return data;
      });
    }, function (err) {
      if (err && err.isAIError) throw err;
      if (err && (err.name === 'AbortError' || /aborted/i.test(String(err.message || '')))) {
        throw makeError('응답 시간이 초과되었습니다(' + Math.round(timeoutMs / 1000) + '초). 사진 수를 줄이거나 잠시 후 다시 시도해 주세요.', 'TIMEOUT', provider);
      }
      throw makeError('AI 서버에 연결하지 못했습니다. 인터넷 연결을 확인하고 잠시 후 다시 시도해 주세요. (' + ((err && err.message) || '네트워크 오류') + ')', 'NETWORK', provider);
    }).then(function (data) {
      if (timer) clearTimeout(timer);
      return data;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  /* ---------------------------------------------------------------------------
   * 6. 제공자별 실제 API 호출
   * ------------------------------------------------------------------------- */
  function requestGemini(opts) {
    var model = String(opts.model || PROVIDERS.gemini.defaultModel).trim();
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) +
      ':generateContent?key=' + encodeURIComponent(opts.apiKey);
    var body = {
      systemInstruction: { parts: [{ text: opts.system }] },
      contents: [{ role: 'user', parts: opts.parts }],
      generationConfig: {
        maxOutputTokens: opts.maxTokens || 8192
      }
    };
    if (!/^gemini-(3\.[5-9]|4|helium)/i.test(model) && opts.temperature != null) {
      body.generationConfig.temperature = opts.temperature;
    }
    return fetchJson(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }, 'gemini', opts).then(function (data) {
      if (data.promptFeedback && data.promptFeedback.blockReason) {
        throw makeError('AI가 요청을 거부했습니다. (사유: ' + data.promptFeedback.blockReason + ')', 'BLOCKED', 'gemini');
      }
      var cand = data.candidates && data.candidates[0];
      if (!cand) throw makeError('AI 응답에 결과가 없습니다. 다시 시도해 주세요.', 'NO_CANDIDATE', 'gemini');
      var parts = (cand.content && cand.content.parts) || [];
      var text = '';
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i];
        if (!p || p.thought === true) continue;
        if (typeof p.text === 'string') text += p.text;
      }
      if (!text && cand.finishReason) {
        throw makeError('AI 응답이 비어 있습니다. (finishReason: ' + cand.finishReason + ') 사진 수를 줄이거나 다시 시도해 주세요.', 'EMPTY_OUTPUT', 'gemini');
      }
      return { text: text, raw: data };
    });
  }

  function requestOpenAI(opts) {
    var model = String(opts.model || PROVIDERS.openai.defaultModel).trim();
    var url = 'https://api.openai.com/v1/chat/completions';
    var userContent = opts.parts;
    if (opts.parts.length === 1 && opts.parts[0].type === 'text') {
      userContent = opts.parts[0].text;
    }
    var body = {
      model: model,
      messages: [
        { role: 'system', content: opts.system },
        { role: 'user', content: userContent }
      ]
    };
    if (!/^(o\d|gpt-[56])/i.test(model)) {
      body.temperature = opts.temperature == null ? 0.75 : opts.temperature;
    }
    if (opts.maxTokens) body.max_tokens = opts.maxTokens;
    return fetchJson(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + opts.apiKey
      },
      body: JSON.stringify(body)
    }, 'openai', opts).then(function (data) {
      var choice = data.choices && data.choices[0];
      if (!choice) throw makeError('AI 응답에 결과가 없습니다. 다시 시도해 주세요.', 'NO_CHOICE', 'openai');
      var c = choice.message && choice.message.content;
      var text = '';
      if (typeof c === 'string') {
        text = c;
      } else if (Array.isArray(c)) {
        for (var i = 0; i < c.length; i++) {
          var x = c[i];
          if (x && typeof x === 'object') text += (x.text || x.content || '');
        }
      }
      if (!text && choice.finish_reason) {
        throw makeError('AI 응답이 비어 있습니다. (finish_reason: ' + choice.finish_reason + ') 다시 시도해 주세요.', 'EMPTY_OUTPUT', 'openai');
      }
      return { text: text, raw: data };
    });
  }

  function requestAnthropic(opts) {
    var model = String(opts.model || PROVIDERS.anthropic.defaultModel).trim();
    var url = 'https://api.anthropic.com/v1/messages';
    var body = {
      model: model,
      max_tokens: opts.maxTokens || 4096,
      system: opts.system,
      messages: [{ role: 'user', content: opts.parts }]
    };
    if (!/^claude-(sonnet|opus|haiku|fable|mythos)-5/i.test(model) && opts.temperature != null) {
      body.temperature = opts.temperature;
    }
    return fetchJson(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': opts.apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify(body)
    }, 'anthropic', opts).then(function (data) {
      var blocks = Array.isArray(data.content) ? data.content : [];
      var text = '';
      for (var i = 0; i < blocks.length; i++) {
        var b = blocks[i];
        if (b && b.type === 'text' && typeof b.text === 'string') text += b.text;
      }
      if (!text && data.stop_reason) {
        throw makeError('AI 응답이 비어 있습니다. (stop_reason: ' + data.stop_reason + ') 다시 시도해 주세요.', 'EMPTY_OUTPUT', 'anthropic');
      }
      return { text: text, raw: data };
    });
  }

  function callProvider(provider, reqOpts) {
    if (provider === 'openai') return requestOpenAI(reqOpts);
    if (provider === 'anthropic') return requestAnthropic(reqOpts);
    return requestGemini(reqOpts);
  }

  /* ---------------------------------------------------------------------------
   * 7. 해시태그 · 본문 토큰화 · HTML 변환
   * ------------------------------------------------------------------------- */
  function parseTagList(input) {
    var arr = [];
    if (Array.isArray(input)) {
      arr = input.slice();
    } else if (typeof input === 'string') {
      arr = input.split(/[\s,]+/);
    } else if (input != null) {
      arr = [String(input)];
    }
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var s = String(arr[i] == null ? '' : arr[i]).trim();
      if (!s) continue;
      s = s.replace(/^#+/, '');
      s = s.replace(/[^\w가-힣ㄱ-ㅎㅏ-ㅣ]/g, '');
      if (!s) continue;
      out.push('#' + s);
    }
    return out;
  }

  function normalizeHashtags(input, max) {
    var list = parseTagList(input);
    var seen = {};
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var key = list[i].toLowerCase();
      if (seen[key]) continue;
      seen[key] = true;
      out.push(list[i]);
    }
    if (max && out.length > max) out = out.slice(0, max);
    return out;
  }

  function tokenizeBody(body) {
    var text = String(body || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
    var lines = text.split('\n');
    var tokens = [];
    var buf = [];

    function flush() {
      if (!buf.length) return;
      tokens.push({ type: 'paragraph', text: buf.join('\n') });
      buf = [];
    }

    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (!t) { flush(); continue; }

      var pm = /^\[?\s*사진\s*(\d+)\s*\]?$/.exec(t);
      if (pm) {
        flush();
        tokens.push({ type: 'photo', n: parseInt(pm[1], 10), text: '[사진 ' + pm[1] + ']' });
        continue;
      }
      var pm2 = /^\[사진\s*(\d+)\]\s*(.+)$/.exec(t);
      if (pm2) {
        flush();
        tokens.push({ type: 'photo', n: parseInt(pm2[1], 10), text: '[사진 ' + pm2[1] + ']' });
        tokens.push({ type: 'paragraph', text: pm2[2].trim() });
        continue;
      }
      var hm = /^(#{1,4})\s+(.+)$/.exec(t);
      if (hm) {
        flush();
        tokens.push({ type: hm[1].length <= 2 ? 'heading' : 'subheading', text: hm[2].trim() });
        continue;
      }
      buf.push(t);
    }
    flush();
    return tokens;
  }

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeRegExp(s) {
    return String(s == null ? '' : s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /* 본문 한 줄의 URL·대표번호를 클릭되는 링크(<a>)로 바꾸고 나머지는 HTML 이스케이프 */
  function linkifyHtml(text) {
    var s = String(text == null ? '' : text);
    var out = '';
    var last = 0;
    var phone = CLOSING_PHONE || '02-2039-2443';
    var re = new RegExp('(https?:\\/\\/[^\\s<>"\']+)|(' + escapeRegExp(phone) + ')', 'g');
    var m;
    while ((m = re.exec(s)) !== null) {
      if (m.index > last) out += escapeHtml(s.slice(last, m.index));
      if (m[1]) {
        var raw = m[1];
        var trail = '';
        var tm = /[.,;:!?)\]}]+$/.exec(raw);
        if (tm) { trail = tm[0]; raw = raw.slice(0, raw.length - trail.length); }
        out += '<a href="' + escapeHtml(raw) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(raw) + '</a>' + escapeHtml(trail);
      } else {
        out += '<a href="tel:' + escapeHtml(phone) + '">' + escapeHtml(m[2] || phone) + '</a>';
      }
      last = m.index + m[0].length;
    }
    if (last < s.length) out += escapeHtml(s.slice(last));
    return out;
  }

  function isBannerMarker(text) {
    return /^\s*\[?\s*마무리\s*배너\s*\]?\s*$/.test(String(text || ''));
  }

  /* 본문에 마무리 연락처 블록(대표번호·카톡 오픈채팅·유튜브)이 들어있는지 */
  function hasClosingContact(body) {
    var s = String(body || '');
    if (CLOSING_PHONE && s.indexOf(CLOSING_PHONE) !== -1) return true;
    if (CLOSING_BANNER_LINK && s.indexOf(CLOSING_BANNER_LINK) !== -1) return true;
    if (CLOSING_YOUTUBE_URL && s.indexOf(CLOSING_YOUTUBE_URL) !== -1) return true;
    return s.indexOf('open.kakao.com/o/gqzkUpfi') !== -1 ||
      s.indexOf('02-2039-2443') !== -1 ||
      s.indexOf('youtube.com/@대한엘리베이터') !== -1;
  }

  /* 네이버 스마트에디터 ONE에 붙여넣었을 때 잘 들어가는 HTML (폰트 크기 스팬 방식)
   * - URL·대표번호는 클릭되는 <a> 링크로 변환
   * - 마무리 연락처가 있으면 맨 끝(또는 [마무리 배너] 마커 자리)에 실제 마무리 배너 이미지(<img>, 카톡 링크 감쌈) 추가 */
  function buildBodyHtml(body) {
    var tokens = tokenizeBody(body);
    var out = [];
    var contact = hasClosingContact(body);
    var bannerPlaced = false;
    for (var i = 0; i < tokens.length; i++) {
      var tk = tokens[i];
      if (tk.type === 'heading') {
        if (i > 0) out.push('<p><br></p>');
        out.push('<p><span style="font-size:24px"><b>' + escapeHtml(tk.text) + '</b></span></p>');
      } else if (tk.type === 'subheading') {
        if (i > 0) out.push('<p><br></p>');
        out.push('<p><span style="font-size:19px"><b>' + escapeHtml(tk.text) + '</b></span></p>');
      } else if (tk.type === 'photo') {
        out.push('<p><span style="color:#888888">' + escapeHtml(tk.text) + '</span></p>');
      } else {
        var lines = tk.text.split('\n');
        var buf = [];
        for (var j = 0; j < lines.length; j++) {
          var ln = lines[j];
          if (isBannerMarker(ln)) {
            if (buf.length) { out.push('<p>' + buf.join('<br>') + '</p>'); buf = []; }
            if (contact) { out.push(CLOSING_BANNER_HTML); bannerPlaced = true; }
            continue;
          }
          buf.push(linkifyHtml(ln));
        }
        if (buf.length) out.push('<p>' + buf.join('<br>') + '</p>');
      }
    }
    if (contact && !bannerPlaced) out.push(CLOSING_BANNER_HTML);
    return out.join('');
  }

  function bodyToPlainText(body) {
    var tokens = tokenizeBody(body);
    var out = [];
    for (var i = 0; i < tokens.length; i++) {
      var tk = tokens[i];
      if (tk.type === 'paragraph') {
        /* [마무리 배너] 마커는 HTML에서 이미지로 바뀌므로 텍스트 비교 대상에서도 제외 */
        var lines = String(tk.text).split('\n').filter(function (ln) { return !isBannerMarker(ln); });
        if (!lines.length) continue;
        out.push(lines.join('\n'));
      } else {
        out.push(tk.text);
      }
    }
    return out.join('\n\n');
  }

  /* ---------------------------------------------------------------------------
   * 8. AI 응답 파서 (관대한 JSON 파싱 + 폴백)
   * ------------------------------------------------------------------------- */
  function sanitizeJsonNewlines(s) {
    var out = '';
    var inStr = false;
    var escape = false;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      if (inStr) {
        if (escape) { escape = false; out += ch; }
        else if (ch === '\\') { escape = true; out += ch; }
        else if (ch === '"') { inStr = false; out += ch; }
        else if (ch === '\n') { out += '\\n'; }
        else if (ch === '\r') { /* 무시 */ }
        else if (ch === '\t') { out += '\\t'; }
        else out += ch;
      } else {
        if (ch === '"') inStr = true;
        out += ch;
      }
    }
    return out;
  }

  function tryParseJsonLoose(str) {
    var s = String(str || '').trim();
    if (!s) return null;
    var noTrailing = s.replace(/,\s*([}\]])/g, '$1');
    var attempts = [
      s,
      noTrailing,
      sanitizeJsonNewlines(noTrailing),
      sanitizeJsonNewlines(noTrailing).replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'")
    ];
    for (var i = 0; i < attempts.length; i++) {
      try {
        var v = JSON.parse(attempts[i]);
        if (v && typeof v === 'object') return v;
      } catch (e) {}
    }
    return null;
  }

  function pickFirst(obj, keys) {
    for (var i = 0; i < keys.length; i++) {
      if (obj[keys[i]] != null) return obj[keys[i]];
    }
    return null;
  }

  /* ---------------------------------------------------------------------------
   * 7-b. 썸네일 이미지 문구 (badge / line1 / line2 / footer) 정규화·폴백
   * ------------------------------------------------------------------------- */
  function cleanOneLine(s) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  }

  function clipText(s, max) {
    var t = cleanOneLine(s);
    if (!t || !max || t.length <= max) return t;
    return t.slice(0, max).trim();
  }

  /* AI가 준 thumbnail(객체 또는 4줄 문자열)을 { badge, line1, line2, footer } 로 정리. 없으면 null */
  function normalizeThumbnail(th) {
    if (th == null) return null;
    var src = th;
    if (typeof th === 'string') {
      var arr = String(th).split(/\r?\n/).map(cleanOneLine).filter(function (x) { return !!x; });
      if (arr.length >= 2) src = { badge: arr[0], line1: arr[1], line2: arr[2] || '', footer: arr[3] || '' };
      else return null;
    }
    if (!src || typeof src !== 'object' || Array.isArray(src)) return null;
    var badge = cleanOneLine(pickFirst(src, ['badge', '배지', 'badgeText', 'top', 'label']));
    var line1 = cleanOneLine(pickFirst(src, ['line1', 'line_1', 'headline', 'main', 'mainText', '메인 문구 1', '메인문구1']));
    var line2 = cleanOneLine(pickFirst(src, ['line2', 'line_2', 'subheadline', 'sub', 'subText', '메인 문구 2', '메인문구2']));
    var footer = cleanOneLine(pickFirst(src, ['footer', '하단 바', '하단바', 'bottom', 'foot']));
    if (!badge && !line1 && !line2 && !footer) return null;
    return { badge: badge, line1: line1, line2: line2, footer: footer };
  }

  var THUMB_REGION_RE = /^(?:서울|부산|대구|인천|광주|대전|울산|세종|수원|성남|고양|용인|부천|안산|안양|김포|평택|구리|남양주|하남|광명|군포|이천|양주|오산|파주|의정부|화성|시흥|포천|상주|양평|여주|원주|천안|청주|전주|목포|여수|순천|창원|진주|포항|경주|제주|강릉|춘천|충주|익산|군산|[가-힣]{1,5}(?:구|시|군|동|읍|면))$/;
  var THUMB_BUILDING_RE = /(빌라|아파트|빌딩|오피스텔|호텔|모텔|음식점|교회|병원|상가|학교|센터|건물|주택|공장|창고|학원|약국|마트|식당|카페|사무실|상점)/;

  /* AI가 thumbnail을 빠뜨렸을 때 제목·본문에서 만드는 기본 썸네일 문구 */
  function makeFallbackThumbnail(title, topic, body) {
    var t = cleanOneLine(title || topic || '');
    var bodyText = String(body || '');
    var segs = t.split(/\s*[|｜]\s*/);
    var head = (segs[0] || '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
    var tail = (segs[1] || '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();

    var toks = head.split(/\s+/).filter(function (x) { return !!x; });
    var region = '';
    var building = '';
    var buildingIdx = -1;
    for (var i = 0; i < toks.length; i++) {
      if (!building && i > 0 && THUMB_BUILDING_RE.test(toks[i])) { building = toks[i]; buildingIdx = i; }
      if (!region && THUMB_REGION_RE.test(toks[i])) region = toks[i];
    }
    if (!region && buildingIdx > 0 && !/^(긴급|현장|후기|엘리베이터|승강기)$/.test(toks[buildingIdx - 1])) {
      region = toks[buildingIdx - 1];
    }
    var badge;
    if (region || building) {
      badge = cleanOneLine((region || '') + ' ' + (building || '')) + ' 현장후기';
    } else {
      badge = /후기/.test(t) ? '대한승강기 현장후기' : '대한승강기 정보';
    }

    var drop = [region, building, '엘리베이터', '승강기', '리프트', '후기', '현장', '긴급', '대한승강기', '대한엘리베이터'];
    var l1toks = toks.filter(function (tok) {
      var x = tok.replace(/[:,.!~·]+$/g, '');
      if (!x) return false;
      for (var d = 0; d < drop.length; d++) {
        if (drop[d] && x === drop[d]) return false;
      }
      return true;
    }).map(function (tok) { return tok.replace(/^[:]+/, ''); });
    var line1 = clipText(l1toks.join(' '), 16) || clipText(head, 16) || clipText(t, 16) || '대한승강기';

    var line2 = '';
    if (tail) {
      var tl = clipText(tail.split(/\s*[,，]\s*/)[0].replace(/[.。!]+$/, ''), 16);
      line2 = (tl.charAt(0) === '/' ? tl : '/ ' + tl);
      if (!/[!！]$/.test(line2)) line2 += '!';
    } else if (/절감/.test(bodyText)) {
      line2 = '/ 비용 절감 수리!';
    } else {
      line2 = '/ 대한승강기';
    }

    var footer = /테스트/.test(bodyText)
      ? '정상 작동 테스트 완료 | 대한승강기'
      : '정직한 진단 · 합리적인 비용 | 대한승강기';

    return {
      badge: clipText(badge, 18),
      line1: clipText(line1, 18),
      line2: clipText(line2, 22),
      footer: clipText(footer, 28)
    };
  }

  /* AI가 만든 thumbnail + 비어 있는 항목은 제목/본문 기반 폴백으로 항상 4개 값을 채움 */
  function buildThumbnail(thumb, title, opts, body) {
    var fb = makeFallbackThumbnail(title, opts && opts.topic, body);
    var src = normalizeThumbnail(thumb) || {};
    var out = {
      badge: cleanOneLine(src.badge) || fb.badge,
      line1: cleanOneLine(src.line1) || fb.line1,
      line2: cleanOneLine(src.line2) || fb.line2,
      footer: cleanOneLine(src.footer) || fb.footer
    };
    if (out.line2 && out.line2.charAt(0) !== '/') out.line2 = '/ ' + out.line2;
    return out;
  }

  function normalizeDraftObject(obj) {
    if (Array.isArray(obj)) obj = obj[0];
    if (!obj || typeof obj !== 'object') return null;

    var title = pickFirst(obj, ['title', '제목', 'headline', 'subject']);
    var body = pickFirst(obj, ['body', 'content', '본문', 'text', 'markdown']);
    var tags = pickFirst(obj, ['hashtags', 'tags', '해시태그', 'tagList', 'keywords']);
    var thumbnail = normalizeThumbnail(pickFirst(obj, ['thumbnail', '썸네일', 'thumb', 'coverText', 'thumbnailText']));

    if (body == null && obj.draft && typeof obj.draft === 'object' && !Array.isArray(obj.draft)) {
      return normalizeDraftObject(obj.draft);
    }
    if (body && typeof body === 'object' && !Array.isArray(body)) {
      body = body.text != null ? body.text : (body.content != null ? body.content : '');
    }
    if (Array.isArray(body)) body = body.join('\n\n');
    if (body == null) return null;

    title = title == null ? '' : String(title).trim();
    body = String(body).replace(/\r\n?/g, '\n').trim();
    if (!body) return null;

    return { title: title, body: body, hashtags: parseTagList(tags), thumbnail: thumbnail };
  }

  function extractStringField(text, names) {
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      var re = new RegExp('"' + name + '"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"');
      var m = re.exec(text);
      if (!m) {
        re = new RegExp('(?:^|[\\{,\\s])' + name + '\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"');
        m = re.exec(text);
      }
      if (m && m[1] != null) {
        try { return JSON.parse('"' + m[1] + '"'); }
        catch (e) {
          return m[1].replace(/\\n/g, '\n').replace(/\\"/g, '"').replace(/\\\\/g, '\\');
        }
      }
    }
    return '';
  }

  /* JSON이 깨졌을 때 thumbnail 객체 안의 4개 문자열을 정규식으로 건져냄 */
  function extractThumbnailField(text) {
    var m = /"thumbnail"\s*:\s*\{([\s\S]*?)\}/.exec(text);
    if (!m) m = /"썸네일"\s*:\s*\{([\s\S]*?)\}/.exec(text);
    if (!m) return null;
    var inner = m[1];
    var th = {
      badge: extractStringField(inner, ['badge', '배지']),
      line1: extractStringField(inner, ['line1', 'line_1', 'headline', 'main']),
      line2: extractStringField(inner, ['line2', 'line_2', 'subheadline', 'sub']),
      footer: extractStringField(inner, ['footer', '하단바', 'bottom'])
    };
    if (!th.badge && !th.line1 && !th.line2 && !th.footer) return null;
    return th;
  }

  function extractStringArrayField(text, names) {
    for (var i = 0; i < names.length; i++) {
      var re = new RegExp('"' + names[i] + '"\\s*:\\s*\\[([\\s\\S]*?)\\]');
      var m = re.exec(text);
      if (!m) continue;
      var inner = m[1];
      var items = [];
      var sre = /"(?:\\.|[^"\\])*"/g;
      var mm;
      while ((mm = sre.exec(inner)) !== null) {
        try { items.push(JSON.parse(mm[0])); } catch (e) { items.push(mm[0].replace(/^"|"$/g, '')); }
      }
      if (!items.length) {
        var parts = inner.split(',');
        for (var j = 0; j < parts.length; j++) {
          var v = parts[j].replace(/^[\s"']+|[\s"']+$/g, '');
          if (v) items.push(v);
        }
      }
      return items;
    }
    return [];
  }

  function parseDraftResponse(rawText) {
    var text = String(rawText == null ? '' : rawText).replace(/^\uFEFF/, '').trim();
    if (!text) {
      throw makeError('AI가 빈 응답을 보냈습니다. 다시 시도해 주세요.', 'EMPTY_RESPONSE');
    }

    var candidates = [text];
    var fenceRe = /```(?:json|JSON|javascript|js)?\s*([\s\S]*?)```/g;
    var fm;
    while ((fm = fenceRe.exec(text)) !== null) {
      if (fm[1] && fm[1].trim()) candidates.push(fm[1].trim());
    }
    var first = text.indexOf('{');
    var last = text.lastIndexOf('}');
    if (first !== -1 && last > first) candidates.push(text.slice(first, last + 1));

    for (var i = 0; i < candidates.length; i++) {
      var cand = candidates[i];
      var obj = tryParseJsonLoose(cand);
      if (!obj) {
        var f = cand.indexOf('{');
        var l = cand.lastIndexOf('}');
        if (f !== -1 && l > f) obj = tryParseJsonLoose(cand.slice(f, l + 1));
      }
      if (obj) {
        var draft = normalizeDraftObject(obj);
        if (draft) return draft;
      }
    }

    /* 정규식 폴백: JSON이 조금 깨져도 title/body/hashtags 를 건져냄 */
    var title = extractStringField(text, ['title', '제목', 'headline']);
    var body = extractStringField(text, ['body', 'content', '본문']);
    if (!body) {
      var bodyArr = extractStringArrayField(text, ['body']);
      if (bodyArr.length) body = bodyArr.join('\n\n');
    }
    var tags = extractStringArrayField(text, ['hashtags', 'tags', '해시태그']);
    var thumb = extractThumbnailField(text);
    if (body) {
      return { title: title || '', body: body.replace(/\r\n?/g, '\n').trim(), hashtags: parseTagList(tags), thumbnail: thumb };
    }

    /* 최후 폴백: 코드펜스/설명을 걷어내고 첫 줄을 제목으로 사용 */
    var plain = text.replace(/```[a-zA-Z]*\s*/g, '').replace(/```/g, '').trim();
    var lines = plain.split('\n');
    var cleaned = [];
    for (var k = 0; k < lines.length; k++) {
      var ln = lines[k].trim();
      if (ln) cleaned.push(ln);
    }
    if (cleaned.length >= 2) {
      var rest = cleaned.slice(1);
      var guessTags = [];
      var lastLine = rest[rest.length - 1] || '';
      if (lastLine && /^(#[^\s#]+\s*)+$/.test(lastLine)) {
        guessTags = parseTagList(lastLine);
        rest = rest.slice(0, rest.length - 1);
      }
      return {
        title: cleaned[0].replace(/^#+\s*/, '').slice(0, 120),
        body: rest.join('\n'),
        hashtags: guessTags,
        thumbnail: null
      };
    }

    throw makeError('AI 응답을 글 형식으로 정리하지 못했습니다. 다시 생성을 시도해 주세요.', 'PARSE_FAILED');
  }

  /* ---------------------------------------------------------------------------
   * 9. 후처리 (제목/본문 정리, 사진 마커, 고정 서명, 해시태그 병합)
   * ------------------------------------------------------------------------- */
  function cleanBody(body, o) {
    var b = String(body || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
    b = b.replace(/\*\*(.+?)\*\*/g, '$1');
    b = b.replace(/^\s*#\s+(.+)$/gm, '## $1');
    b = b.replace(/^\s*#{3,}\s+(.+)$/gm, '## $1');
    if (o && o.options && o.options.subheadings === false) {
      b = b.replace(/^\s*#{2,}\s+(.+)$/gm, '$1');
    }
    b = b.replace(/\n{3,}/g, '\n\n').trim();
    return b;
  }

  function ensurePhotoMarkers(body, count) {
    if (!count || count <= 0) return body;
    var present = {};
    var re = /\[사진\s*(\d+)\]/g;
    var m;
    while ((m = re.exec(body)) !== null) present[parseInt(m[1], 10)] = true;
    var missing = [];
    for (var i = 1; i <= count; i++) {
      if (!present[i]) missing.push(i);
    }
    if (!missing.length) return body;
    var tail = [];
    for (var j = 0; j < missing.length; j++) tail.push('[사진 ' + missing[j] + ']');
    return String(body).replace(/\s+$/, '') + '\n\n' + tail.join('\n\n');
  }

  function normMatch(s) {
    return String(s || '').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
  }

  function applySignature(body, signature, useClosing) {
    if (!useClosing) return body;
    var sig = String(signature || '').replace(/\r\n?/g, '\n').trim();
    if (!sig) return body;

    var filled = sig.replace(/\[증상\s*\/\s*교체\s*비용\]/g, '증상이나 교체 비용');
    var nf = normMatch(filled);
    var probe = nf.length > 50 ? nf.slice(-50) : nf;
    var nb = normMatch(body);
    if (nb.indexOf(probe) !== -1) return body; /* AI가 이미 맺음말을 포함한 경우 */

    var cIdx = sig.indexOf('📞');
    if (cIdx === -1) cIdx = sig.indexOf('💬');
    if (cIdx !== -1 && nb.indexOf(normMatch('감사합니다. 대한승강기입니다.')) !== -1) {
      /* AI가 연락처 블록을 약간 변형(이모지 생략 등)해 이미 넣었다면 중복 추가하지 않음 */
      var contactBlock = sig.slice(cIdx).trim();
      var phones = contactBlock.match(/0\d{1,2}-\d{3,4}-\d{4}/g) || [];
      var urls = contactBlock.match(/https?:\/\/[^\s)]+/g) || [];
      var alreadyHasContact = false;
      for (var p = 0; p < phones.length; p++) {
        if (nb.indexOf(phones[p]) !== -1) { alreadyHasContact = true; break; }
      }
      if (!alreadyHasContact) {
        for (var u = 0; u < urls.length; u++) {
          if (nb.indexOf(normMatch(urls[u])) !== -1) { alreadyHasContact = true; break; }
        }
      }
      if (alreadyHasContact) return body;
      /* 인사말은 있고 연락처 안내 블록만 빠진 경우 */
      return String(body).replace(/\s+$/, '') + '\n\n' + contactBlock;
    }
    return String(body).replace(/\s+$/, '') + '\n\n' + filled;
  }

  function finalizeDraft(draft, o, rawText) {
    var opts = o || {};
    var options = opts.options || {};
    var photos = Array.isArray(opts.photos) ? opts.photos.slice(0, MAX_PHOTOS) : [];

    var title = String(draft.title || '').replace(/\s+/g, ' ').trim();
    if (!title) {
      var tText = bodyToPlainText(draft.body || '').split('\n')[0] || '';
      title = tText.slice(0, 60).trim() || String(opts.topic || '').trim().slice(0, 60) || '네이버 블로그 글';
    }

    var body = cleanBody(draft.body || '', opts);

    /* 본문 첫 줄이 제목과 똑같으면 제거 */
    var bodyLines = body.split('\n');
    if (bodyLines.length > 1 && bodyLines[0].replace(/^#+\s*/, '').trim() === title) {
      bodyLines.shift();
      while (bodyLines.length && !bodyLines[0].trim()) bodyLines.shift();
      body = bodyLines.join('\n').trim();
    }

    body = ensurePhotoMarkers(body, photos.length);

    if (options.closing !== false && String(opts.signature || '').trim()) {
      body = applySignature(body, opts.signature, true);
    }

    var tags = [];
    if (String(opts.fixedHashtags || '').trim()) {
      tags = tags.concat(parseTagList(opts.fixedHashtags));
    }
    if (options.hashtags !== false) {
      tags = tags.concat(draft.hashtags || []);
    }
    tags = normalizeHashtags(tags, 30);

    var thumbnail = buildThumbnail(draft.thumbnail, title, { topic: opts.topic }, body);

    return {
      title: title,
      body: body.trim(),
      hashtags: tags,
      hashtagsText: tags.join(' '),
      thumbnail: thumbnail,
      raw: rawText || ''
    };
  }

  /* ---------------------------------------------------------------------------
   * 9-b. 원격 설정(Remote Config) — GitHub raw / gist JSON으로 모델·프롬프트·맺음말·해시태그·예시·배너 갱신
   * ------------------------------------------------------------------------- */
  function isAllowedRemoteConfigUrl(url) {
    var u = String(url || '').trim();
    if (!u || /[\s<>"']/.test(u)) return false;
    return /^https:\/\/raw\.githubusercontent\.com\/\S+$/i.test(u) ||
      /^https:\/\/gist\.githubusercontent\.com\/\S+$/i.test(u);
  }

  function sanitizeRemoteHttpUrl(u, httpsOnly) {
    var s = cleanOneLine(u);
    if (!s || /[\s<>"']/.test(s)) return '';
    if (httpsOnly) {
      if (!/^https:\/\//i.test(s)) return '';
    } else if (!/^https?:\/\//i.test(s)) {
      return '';
    }
    return s.slice(0, 2000);
  }

  /* 원격 JSON을 검증·정리해 안전하게 적용할 수 있는 형태로 반환 (잘못된 항목은 버림) */
  function sanitizeRemoteConfig(cfg) {
    if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return null;
    var out = {};
    var any = false;
    var version = cleanOneLine(cfg.version);
    if (version) { out.version = version.slice(0, 80); any = true; }
    var updatedAt = cleanOneLine(cfg.updatedAt);
    if (updatedAt) { out.updatedAt = updatedAt.slice(0, 80); any = true; }

    if (cfg.models && typeof cfg.models === 'object' && !Array.isArray(cfg.models)) {
      var models = {};
      Object.keys(PROVIDERS).forEach(function (provider) {
        var list = cfg.models[provider];
        if (!Array.isArray(list)) return;
        var cleaned = [];
        var seen = {};
        for (var i = 0; i < list.length && cleaned.length < 30; i++) {
          var m = list[i];
          var rawValue = typeof m === 'string' ? m : (m && (m.value != null ? m.value : (m.id != null ? m.id : m.name)));
          var value = cleanOneLine(rawValue);
          if (!value || value.length > 120 || seen[value]) continue;
          var rawLabel = (m && typeof m === 'object') ? (m.label != null ? m.label : (m.name != null ? m.name : value)) : value;
          var label = cleanOneLine(rawLabel) || value;
          seen[value] = true;
          cleaned.push({ value: value, label: label.slice(0, 160) });
        }
        if (cleaned.length) { models[provider] = cleaned; any = true; }
      });
      if (Object.keys(models).length) out.models = models;
    }

    if (cfg.defaultModels && typeof cfg.defaultModels === 'object' && !Array.isArray(cfg.defaultModels)) {
      var dm = {};
      Object.keys(PROVIDERS).forEach(function (provider) {
        var v = cleanOneLine(cfg.defaultModels[provider]);
        if (v && v.length <= 120) { dm[provider] = v; any = true; }
      });
      if (Object.keys(dm).length) out.defaultModels = dm;
    }

    if (typeof cfg.signature === 'string' && cfg.signature.trim()) {
      out.signature = cfg.signature.replace(/\r\n?/g, '\n').trim().slice(0, 8000);
      any = true;
    }
    if (typeof cfg.hashtags === 'string' && cfg.hashtags.trim()) {
      out.hashtags = cleanOneLine(cfg.hashtags).slice(0, 4000);
      any = true;
    }
    if (typeof cfg.styleSamples === 'string' && cfg.styleSamples.trim()) {
      out.styleSamples = cfg.styleSamples.replace(/\r\n?/g, '\n').trim().slice(0, 200000);
      any = true;
    }
    var bannerUrl = sanitizeRemoteHttpUrl(cfg.bannerUrl, true);
    if (bannerUrl) { out.bannerUrl = bannerUrl; any = true; }
    var bannerLink = sanitizeRemoteHttpUrl(cfg.bannerLink, true);
    if (bannerLink) { out.bannerLink = bannerLink; any = true; }
    if (typeof cfg.bannerAlt === 'string' && cfg.bannerAlt.trim()) {
      out.bannerAlt = cleanOneLine(cfg.bannerAlt).slice(0, 300);
      any = true;
    }
    var youtubeUrl = sanitizeRemoteHttpUrl(cfg.youtubeUrl, true);
    if (youtubeUrl) { out.youtubeUrl = youtubeUrl; any = true; }
    var phone = cleanOneLine(cfg.phone).replace(/[^0-9-]/g, '');
    if (/^0\d{1,2}-\d{3,4}-\d{4}$/.test(phone)) { out.phone = phone; any = true; }
    var promptAppend = '';
    if (typeof cfg.promptAppend === 'string') promptAppend = cfg.promptAppend.trim();
    else if (cfg.prompts && typeof cfg.prompts === 'object' && typeof cfg.prompts.append === 'string') promptAppend = cfg.prompts.append.trim();
    if (promptAppend) { out.promptAppend = promptAppend.slice(0, 20000); any = true; }

    return any ? out : null;
  }

  /* 정리된 원격 설정을 PROVIDERS / 내장 기본값(DAESUNG_*) / 마무리 배너 상수에 적용.
   * 적용 전 값(previous)과 적용 결과(applied)를 돌려주어, sidepanel이 "사용자가 건드리지 않은 기본 프리셋"만 안전하게 갱신할 수 있게 함. */
  function applyRemoteConfig(cfg) {
    var clean = sanitizeRemoteConfig(cfg);
    if (!clean) return null;

    var prevSig = DAESUNG_SIGNATURE;
    var prevTags = DAESUNG_HASHTAGS;
    var prevSamples = DAESUNG_STYLE_SAMPLES;
    var prevDefaults = {};
    Object.keys(PROVIDERS).forEach(function (p) { prevDefaults[p] = PROVIDERS[p].defaultModel; });
    var applied = {};

    if (clean.models) {
      Object.keys(clean.models).forEach(function (provider) {
        if (!PROVIDERS[provider]) return;
        PROVIDERS[provider].models = clean.models[provider].slice();
        applied.models = true;
      });
    }
    if (clean.defaultModels) {
      Object.keys(clean.defaultModels).forEach(function (provider) {
        if (!PROVIDERS[provider]) return;
        PROVIDERS[provider].defaultModel = clean.defaultModels[provider];
        applied.defaultModels = true;
      });
    }
    /* 기본 모델이 모델 목록에 없으면 맨 앞에 추가 */
    var currentDefaults = {};
    Object.keys(PROVIDERS).forEach(function (p) {
      var dm = PROVIDERS[p].defaultModel;
      currentDefaults[p] = dm;
      var has = false;
      for (var i = 0; i < PROVIDERS[p].models.length; i++) {
        if (PROVIDERS[p].models[i].value === dm) { has = true; break; }
      }
      if (!has && dm) PROVIDERS[p].models.unshift({ value: dm, label: dm + ' (권장 · 원격 기본값)' });
    });

    if (clean.signature) { DAESUNG_SIGNATURE = clean.signature; applied.signature = DAESUNG_SIGNATURE; }
    if (clean.hashtags) { DAESUNG_HASHTAGS = clean.hashtags; applied.hashtags = DAESUNG_HASHTAGS; }
    if (clean.styleSamples) { DAESUNG_STYLE_SAMPLES = clean.styleSamples; applied.styleSamples = DAESUNG_STYLE_SAMPLES; }
    if (clean.bannerUrl) { CLOSING_BANNER_URL = clean.bannerUrl; applied.bannerUrl = CLOSING_BANNER_URL; }
    if (clean.bannerLink) { CLOSING_BANNER_LINK = clean.bannerLink; applied.bannerLink = CLOSING_BANNER_LINK; }
    if (clean.bannerAlt) { CLOSING_BANNER_ALT = clean.bannerAlt; applied.bannerAlt = CLOSING_BANNER_ALT; }
    if (clean.bannerUrl || clean.bannerLink || clean.bannerAlt) {
      CLOSING_BANNER_HTML = buildClosingBannerHtml();
      applied.bannerHtml = CLOSING_BANNER_HTML;
    }
    if (clean.youtubeUrl) { CLOSING_YOUTUBE_URL = clean.youtubeUrl; applied.youtubeUrl = CLOSING_YOUTUBE_URL; }
    if (clean.phone) { CLOSING_PHONE = clean.phone; applied.phone = CLOSING_PHONE; }
    if (clean.promptAppend) { REMOTE_PROMPT_APPEND = clean.promptAppend; applied.promptAppend = REMOTE_PROMPT_APPEND; }

    /* 공개 객체(BlogAI)에도 최신 값 반영 */
    if (global.BlogAI) {
      var B = global.BlogAI;
      B.DAESUNG_SIGNATURE = DAESUNG_SIGNATURE;
      B.DAESUNG_HASHTAGS = DAESUNG_HASHTAGS;
      B.DAESUNG_STYLE_SAMPLES = DAESUNG_STYLE_SAMPLES;
      B.CLOSING_BANNER_URL = CLOSING_BANNER_URL;
      B.CLOSING_BANNER_LINK = CLOSING_BANNER_LINK;
      B.CLOSING_BANNER_ALT = CLOSING_BANNER_ALT;
      B.CLOSING_BANNER_HTML = CLOSING_BANNER_HTML;
      B.CLOSING_PHONE = CLOSING_PHONE;
      B.CLOSING_YOUTUBE_URL = CLOSING_YOUTUBE_URL;
      B.REMOTE_PROMPT_APPEND = REMOTE_PROMPT_APPEND;
    }

    return {
      ok: true,
      version: clean.version || '',
      updatedAt: clean.updatedAt || '',
      applied: applied,
      previous: { signature: prevSig, hashtags: prevTags, styleSamples: prevSamples, defaultModels: prevDefaults },
      defaultModels: currentDefaults,
      config: clean
    };
  }

  /* 원격 JSON 다운로드 (짧은 타임아웃). 실패하면 reject — 호출부가 내장/캐시 기본값으로 조용히 폴백 */
  function fetchRemoteConfig(url, timeoutMs) {
    var u = String(url || '').trim();
    if (!isAllowedRemoteConfigUrl(u)) {
      return Promise.reject(makeError('원격 설정 URL은 https://raw.githubusercontent.com/... 또는 https://gist.githubusercontent.com/... 주소만 지원합니다.', 'REMOTE_URL', 'remote'));
    }
    var ms = timeoutMs || 6000;
    var timer = null;
    var controller = null;
    try {
      if (typeof AbortController !== 'undefined') {
        controller = new AbortController();
        timer = setTimeout(function () {
          try { controller.abort(); } catch (e) {}
        }, ms);
      }
    } catch (e) {}

    return Promise.resolve().then(function () {
      return fetch(u, { method: 'GET', cache: 'no-store', signal: controller ? controller.signal : undefined });
    }).then(function (res) {
      if (!res.ok) {
        if (res.status === 404) throw makeError('아직 원격 설정 파일이 게시되지 않았거나 찾을 수 없습니다(HTTP 404). 내장 기본값으로 계속 동작합니다.', 'REMOTE_HTTP', 'remote');
        throw makeError('원격 설정을 불러오지 못했습니다(HTTP ' + res.status + '). 내장 기본값으로 계속 동작합니다.', 'REMOTE_HTTP', 'remote');
      }
      return res.text();
    }).then(function (text) {
      var data = null;
      try { data = JSON.parse(String(text || '').replace(/^\uFEFF/, '')); } catch (e) { data = null; }
      if (!data) throw makeError('원격 설정 파일이 올바른 JSON 형식이 아닙니다.', 'REMOTE_JSON', 'remote');
      var clean = sanitizeRemoteConfig(data);
      if (!clean) throw makeError('원격 설정 파일에 적용할 항목이 없습니다.', 'REMOTE_EMPTY', 'remote');
      return clean;
    }, function (err) {
      if (err && err.code && String(err.code).indexOf('REMOTE_') === 0) throw err;
      if (err && (err.name === 'AbortError' || /aborted/i.test(String(err.message || '')))) {
        throw makeError('원격 설정 요청 시간이 초과되었습니다(' + Math.round(ms / 1000) + '초).', 'REMOTE_TIMEOUT', 'remote');
      }
      throw makeError('원격 설정에 연결하지 못했습니다. 오프라인이면 내장 기본값으로 계속 동작합니다.', 'REMOTE_NETWORK', 'remote');
    }).then(function (data) {
      if (timer) clearTimeout(timer);
      return data;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  /* ---------------------------------------------------------------------------
   * 10. 공개 API
   * ------------------------------------------------------------------------- */
  function generateDraft(options) {
    var o = options || {};
    var provider = PROVIDERS[o.provider] ? o.provider : 'gemini';
    var apiKey = String(o.apiKey || '').trim();
    var model = String(o.model || PROVIDERS[provider].defaultModel).trim();

    if (!apiKey) {
      return Promise.reject(makeError('API 키가 필요합니다. [설정 · 프리셋] 탭에서 ' + PROVIDERS[provider].label + ' API 키를 입력해 주세요.', 'NO_API_KEY', provider));
    }
    if (!String(o.topic || '').trim() && !String(o.notes || '').trim() && !(Array.isArray(o.photos) && o.photos.length > 0)) {
      return Promise.reject(makeError('주제·참고 메모·사진 중 하나는 입력해 주세요.', 'NO_INPUT', provider));
    }

    var system = buildSystemPrompt();
    var userPrompt = buildUserPrompt(o);
    var photos = normalizePhotosForApi(o.photos);
    var parts = collectParts(provider, userPrompt, photos);
    var reqOpts = {
      model: model,
      apiKey: apiKey,
      system: system,
      parts: parts,
      temperature: o.temperature == null ? 0.75 : o.temperature,
      maxTokens: provider === 'anthropic' ? 4096 : (provider === 'gemini' ? 8192 : 0),
      timeoutMs: o.timeoutMs || 180000
    };

    return callProvider(provider, reqOpts).then(function (res) {
      var draft = parseDraftResponse(res.text);
      return finalizeDraft(draft, o, res.text);
    });
  }

  function testConnection(options) {
    var o = options || {};
    var provider = PROVIDERS[o.provider] ? o.provider : 'gemini';
    var apiKey = String(o.apiKey || '').trim();
    var model = String(o.model || PROVIDERS[provider].defaultModel).trim();
    if (!apiKey) {
      return Promise.reject(makeError('API 키를 먼저 입력해 주세요.', 'NO_API_KEY', provider));
    }
    var t0 = Date.now();
    var parts = collectParts(provider, '연결 테스트입니다. 정확히 "연결 성공"이라고만 답하세요.', []);
    var reqOpts = {
      model: model,
      apiKey: apiKey,
      system: '너는 연결 테스트 도우미입니다. 요청받은 문구만 짧게 답하세요.',
      parts: parts,
      temperature: 0,
      maxTokens: provider === 'gemini' ? 1024 : (provider === 'anthropic' ? 32 : 0),
      timeoutMs: 45000
    };
    return callProvider(provider, reqOpts).then(function (res) {
      return {
        ok: true,
        provider: provider,
        model: model,
        text: String(res.text || '').trim().slice(0, 80),
        latencyMs: Date.now() - t0
      };
    });
  }

  global.BlogAI = {
    PROVIDERS: PROVIDERS,
    TONES: TONES,
    LENGTHS: LENGTHS,
    TONE_GUIDE: TONE_GUIDE,
    MAX_PHOTOS: MAX_PHOTOS,
    DAESUNG_SIGNATURE: DAESUNG_SIGNATURE,
    DAESUNG_HASHTAGS: DAESUNG_HASHTAGS,
    DAESUNG_STYLE_SAMPLES: DAESUNG_STYLE_SAMPLES,
    CLOSING_BANNER_LOCAL: CLOSING_BANNER_LOCAL,
    CLOSING_BANNER_URL: CLOSING_BANNER_URL,
    CLOSING_BANNER_LINK: CLOSING_BANNER_LINK,
    CLOSING_BANNER_ALT: CLOSING_BANNER_ALT,
    CLOSING_BANNER_HTML: CLOSING_BANNER_HTML,
    CLOSING_PHONE: CLOSING_PHONE,
    CLOSING_YOUTUBE_URL: CLOSING_YOUTUBE_URL,
    buildSystemPrompt: buildSystemPrompt,
    buildUserPrompt: buildUserPrompt,
    generateDraft: generateDraft,
    testConnection: testConnection,
    parseDraftResponse: parseDraftResponse,
    finalizeDraft: finalizeDraft,
    tokenizeBody: tokenizeBody,
    buildBodyHtml: buildBodyHtml,
    linkifyHtml: linkifyHtml,
    isBannerMarker: isBannerMarker,
    hasClosingContact: hasClosingContact,
    bodyToPlainText: bodyToPlainText,
    parseTagList: parseTagList,
    normalizeHashtags: normalizeHashtags,
    ensurePhotoMarkers: ensurePhotoMarkers,
    applySignature: applySignature,
    sanitizeJsonNewlines: sanitizeJsonNewlines,
    normalizeThumbnail: normalizeThumbnail,
    makeFallbackThumbnail: makeFallbackThumbnail,
    buildThumbnail: buildThumbnail,
    extractThumbnailField: extractThumbnailField,
    isAllowedRemoteConfigUrl: isAllowedRemoteConfigUrl,
    sanitizeRemoteConfig: sanitizeRemoteConfig,
    applyRemoteConfig: applyRemoteConfig,
    fetchRemoteConfig: fetchRemoteConfig
  };
})(typeof window !== 'undefined' ? window : this);
