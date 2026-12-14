#!/usr/bin/env python3
"""Generate pre-baked studio neural Korean voice clips for Chess Coach.

Uses Microsoft Edge Neural TTS (`edge-tts`) with:
  - jun  (코치 준):  ko-KR-InJoonNeural, rate="+4%", pitch="+0Hz"
  - sora (코치 소라): ko-KR-SunHiNeural,  rate="+5%", pitch="+0Hz"

Outputs:
  - public/voice/jun/<id>.mp3
  - public/voice/sora/<id>.mp3
  - src/voiceManifest.js  (exports VOICE_IDS and VOICE_SET)

Usage:
  /tmp/tts_venv/bin/python scripts/generate-voice-bank.py [--force] [--concurrency 8]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_VOICE_DIR = ROOT / "public" / "voice"
MANIFEST_PATH = ROOT / "src" / "voiceManifest.js"

COACHES: dict[str, dict[str, str]] = {
    "jun": {
        "voice": "ko-KR-InJoonNeural",
        "rate": "+4%",
        "pitch": "+0Hz",
    },
    "sora": {
        "voice": "ko-KR-SunHiNeural",
        "rate": "+5%",
        "pitch": "+0Hz",
    },
}

# 102 distinct voice clips per coach (204 total).
# Every line is punchy (16–36 chars), natural spoken Korean, zero raw SAN,
# and personality-differentiated:
#   - jun  : warm, encouraging, friendly mentor
#   - sora : crisp, sharp, analytical tactician
VOICE_SCRIPTS: dict[str, dict[str, str]] = {
    # ---- Greetings (4) ----
    "greet_w_1": {
        "jun": "안녕하세요! 백으로 첫 수를 힘차게 열어 볼까요?",
        "sora": "반가워요. 백의 주도권을 살려 첫 수를 시작하죠.",
    },
    "greet_w_2": {
        "jun": "오늘도 즐겁게 두어 봐요! 백의 첫 수, 기대되네요.",
        "sora": "준비됐나요? 백으로 깔끔하게 중앙부터 잡아 봅시다.",
    },
    "greet_b_1": {
        "jun": "흑으로 시작하네요! 상대의 첫 수에 차분히 맞서 봐요.",
        "sora": "흑 차례예요. 상대 의도를 읽고 단단히 대응하죠.",
    },
    "greet_b_2": {
        "jun": "좋아요, 흑으로 멋진 반격을 준비해 볼까요?",
        "sora": "흑이라고 물러설 필요 없어요. 균형을 깨뜨려 봅시다.",
    },

    # ---- Openings / Book (11) ----
    "book_generic_1": {
        "jun": "교과서적인 오프닝이에요! 흐름이 아주 좋습니다.",
        "sora": "정석대로 잘 풀어가고 있어요. 전개가 깔끔하네요.",
    },
    "book_generic_2": {
        "jun": "탄탄한 이론 수예요! 안정적으로 출발했네요.",
        "sora": "검증된 오프닝 라인이에요. 기본기가 좋습니다.",
    },
    "book_sicilian": {
        "jun": "시실리안 디펜스네요! 역동적인 싸움이 기대돼요.",
        "sora": "시실리안 디펜스예요. 비대칭 전술 싸움을 노리죠.",
    },
    "book_italian": {
        "jun": "이탈리안 게임이에요! 중앙과 킹사이드가 활짝 열리네요.",
        "sora": "이탈리안 게임이군요. 빠른 전개와 중앙 압박이 핵심이죠.",
    },
    "book_ruy": {
        "jun": "루이 로페즈예요! 깊고 우아한 정통 오프닝이죠.",
        "sora": "루이 로페즈네요. 장기적인 중앙 압박이 돋보입니다.",
    },
    "book_french": {
        "jun": "프렌치 디펜스군요! 단단하게 버티며 반격을 노려요.",
        "sora": "프렌치 디펜스예요. 견고한 폰 구조로 중앙을 겨냥하죠.",
    },
    "book_carokann": {
        "jun": "카로칸 디펜스네요! 튼튼하고 실속 있는 선택이에요.",
        "sora": "카로칸 디펜스군요. 빈틈없이 안정적인 구조입니다.",
    },
    "book_qg": {
        "jun": "퀸즈 갬빗이에요! 중앙 주도권을 강하게 잡아가네요.",
        "sora": "퀸즈 갬빗이네요. 중앙 공간을 과감히 압박합니다.",
    },
    "book_indian": {
        "jun": "킹즈 인디언 스타일이에요! 날카로운 역습을 준비하죠.",
        "sora": "킹즈 인디언 구조예요. 중앙을 내주고 측면을 노리죠.",
    },
    "book_london": {
        "jun": "런던 시스템이네요! 든든한 구조로 차근차근 쌓아가요.",
        "sora": "런던 시스템이에요. 실수 없이 탄탄하게 전개하네요.",
    },
    "book_scandinavian": {
        "jun": "스칸디나비안 디펜스예요! 초반부터 과감하게 부딪치네요.",
        "sora": "스칸디나비안 디펜스군요. 중앙을 곧바로 흔들어 놓습니다.",
    },

    # ---- Positive classes (14) ----
    "brilliant_1": {
        "jun": "와, 정말 눈이 번쩍 뜨이는 환상적인 수예요!",
        "sora": "대단해요! 상식을 깨는 완벽한 브릴리언트 수입니다.",
    },
    "brilliant_2": {
        "jun": "믿기지 않을 만큼 멋져요! 프로 기사의 감각이네요.",
        "sora": "소름 돋는 수읽기예요. 최고의 전술을 찾아냈네요.",
    },
    "brilliant_mate": {
        "jun": "환상적인 마무리예요! 완벽한 체크메이트로 끝냈어요!",
        "sora": "예술적인 피니시입니다. 빈틈없는 체크메이트예요.",
    },
    "great_1": {
        "jun": "아주 훌륭해요! 유일한 정답을 딱 찾아내셨네요.",
        "sora": "정확해요! 이 국면에서 반드시 둬야 할 결정타입니다.",
    },
    "great_2": {
        "jun": "대단해요! 어려운 자리에서 정말 날카롭게 보셨어요.",
        "sora": "훌륭한 판단이에요. 흐름을 단숨에 가져오는 수네요.",
    },
    "best_1": {
        "jun": "최선의 수예요! 지금 국면을 정말 잘 이해하고 계세요.",
        "sora": "정확한 최선입니다. 아주 깔끔하게 풀어냈어요.",
    },
    "best_2": {
        "jun": "딱 맞는 수예요! 아주 시원하게 잘 두셨습니다.",
        "sora": "엔진도 고개를 끄덕일 최선의 선택이에요.",
    },
    "best_3": {
        "jun": "정말 좋아요! 기물들이 살아 숨 쉬는 느낌이네요.",
        "sora": "군더더기 없는 수예요. 정확도가 높습니다.",
    },
    "best_streak": {
        "jun": "연속으로 최선의 수예요! 지금 집중력이 엄청나네요!",
        "sora": "연속 최선입니다. 흔들림 없는 완벽한 흐름이에요.",
    },
    "best_bounceback": {
        "jun": "바로 만회하셨어요! 흔들리지 않는 멘탈이 멋져요.",
        "sora": "좋은 회복이에요. 실수를 바로 지워내는 날카로운 수네요.",
    },
    "excellent_1": {
        "jun": "아주 좋은 수예요! 탄탄하게 잘 이어가고 있어요.",
        "sora": "우수한 선택이에요. 유리한 흐름을 잘 지킵니다.",
    },
    "excellent_2": {
        "jun": "깔끔해요! 포지션이 한층 더 좋아졌어요.",
        "sora": "안정적이고 정확한 수예요. 흠잡을 데 없네요.",
    },
    "good_1": {
        "jun": "괜찮은 수예요! 차분하게 잘 풀어가고 계세요.",
        "sora": "무난하게 좋은 수예요. 균형을 잘 유지했습니다.",
    },
    "good_2": {
        "jun": "좋아요! 큰 무리 없이 안정적으로 이어갔어요.",
        "sora": "합리적인 선택이에요. 다음 계획을 준비하죠.",
    },

    # ---- Positive tactical / positional motifs (22) ----
    "motif_mate": {
        "jun": "체크메이트예요! 정말 멋지게 승부를 결정지으셨어요!",
        "sora": "체크메이트! 완벽한 마무리로 경기를 끝냈습니다.",
    },
    "motif_mate_threat": {
        "jun": "강력한 메이트 위협이에요! 상대가 꼼짝 못 하겠어요.",
        "sora": "날카로운 메이트 위협이네요. 상대를 궁지로 몰았어요.",
    },
    "motif_double_check": {
        "jun": "더블 체크예요! 킹이 피할 수밖에 없는 강력한 수죠.",
        "sora": "치명적인 더블 체크입니다. 상대 방어가 완전히 무너졌어요.",
    },
    "motif_discovered": {
        "jun": "디스커버드 어택이에요! 숨겨둔 공격이 멋지게 터졌네요.",
        "sora": "정확한 디스커버드 어택이네요. 이중 위협이 깔끔합니다.",
    },
    "motif_promote": {
        "jun": "드디어 승진이에요! 새로운 기물로 승기를 잡았네요.",
        "sora": "승진 성공! 이제 확실한 전력 우위입니다.",
    },
    "motif_castle": {
        "jun": "캐슬링 잘하셨어요! 킹이 안전해지고 룩도 연결됐네요.",
        "sora": "좋은 타이밍의 캐슬링이에요. 킹 안전과 룩 전개를 동시에 챙겼죠.",
    },
    "motif_fork": {
        "jun": "멋진 포크예요! 두 곳을 동시에 노리는 날카로운 수네요.",
        "sora": "정확한 포크입니다. 상대는 둘 중 하나를 포기해야 해요.",
    },
    "motif_pin": {
        "jun": "좋은 핀이에요! 상대 기물의 발을 꽉 묶어 두셨네요.",
        "sora": "깔끔한 핀입니다. 상대 기물이 움직이지 못하게 묶었어요.",
    },
    "motif_skewer": {
        "jun": "스큐어 성공이에요! 앞 기물이 피하면 뒤가 잡히죠.",
        "sora": "날카로운 스큐어네요. 일직선상의 약점을 정확히 찔렀어요.",
    },
    "motif_remove_def": {
        "jun": "수비 기물을 딱 제거했어요! 이제 공격이 뚫리겠네요.",
        "sora": "방어자를 제거했네요. 핵심을 꿰뚫는 전술입니다.",
    },
    "motif_trap": {
        "jun": "상대 기물을 완전히 가뒀어요! 도망갈 곳이 없네요.",
        "sora": "완벽한 트랩입니다. 상대 기물의 퇴로를 차단했어요.",
    },
    "motif_queen_tempo": {
        "jun": "퀸을 쫓아내며 템포를 벌었어요! 정말 영리한 수예요.",
        "sora": "퀸을 압박하며 템포를 챙겼네요. 효율적인 전개입니다.",
    },
    "motif_backrank": {
        "jun": "백랭크 약점을 딱 노렸어요! 상대 킹이 아주 위험해요.",
        "sora": "백랭크를 정확히 겨냥했네요. 치명적인 압박입니다.",
    },
    "motif_save_piece": {
        "jun": "위험한 기물을 잘 살렸어요! 꼼꼼하게 보셨네요.",
        "sora": "정확한 회피예요. 불필요한 기물 손실을 막았습니다.",
    },
    "motif_passed_pawn": {
        "jun": "통과 폰이 전진하네요! 상대에게 큰 부담이 될 거예요.",
        "sora": "통과 폰을 밀어붙이네요. 승진 위협이 아주 강력합니다.",
    },
    "motif_check": {
        "jun": "시원한 체크예요! 상대의 리듬을 확 흔들어 놓았네요.",
        "sora": "날카로운 체크입니다. 주도권을 놓지 않고 압박하네요.",
    },
    "motif_endgame_king": {
        "jun": "엔드게임에선 킹이 전사죠! 아주 적극적으로 잘 나왔어요.",
        "sora": "정확한 킹 활성화예요. 엔드게임의 핵심을 잘 짚었네요.",
    },
    "motif_rook_file": {
        "jun": "열린 줄에 룩을 딱 세웠네요! 활동력이 확 살아나요.",
        "sora": "룩을 열린 줄에 배치했어요. 정석적인 포지션 플레이입니다.",
    },
    "motif_outpost": {
        "jun": "든든한 전초기지를 잡았어요! 상대가 쫓아내기 힘들겠네요.",
        "sora": "완벽한 전초기지 점령이에요. 보드 전체를 지배하겠네요.",
    },
    "motif_center": {
        "jun": "중앙을 든든하게 장악했어요! 기물들이 편하게 움직이겠네요.",
        "sora": "중앙 장악이 정확해요. 공간 우위를 확실히 챙겼습니다.",
    },
    "motif_develop": {
        "jun": "기물 전개가 아주 자연스러워요! 공격 준비가 착착 되네요.",
        "sora": "효율적인 전개예요. 모든 기물을 빠르게 전투에 투입하죠.",
    },
    "motif_capture_gain": {
        "jun": "이득 보는 교환이에요! 기물 점수에서 앞서 나가네요.",
        "sora": "확실한 기물 이득입니다. 계산이 아주 정확했어요.",
    },

    # ---- Negative classes (8) ----
    "inaccuracy_1": {
        "jun": "조금 아쉬운 수예요. 더 적극적인 자리가 있었어요.",
        "sora": "약간 부정확해요. 더 날카로운 수가 있었습니다.",
    },
    "inaccuracy_2": {
        "jun": "살짝 느슨했네요. 괜찮아요, 다음 수로 바로 잡아 봐요.",
        "sora": "조금 느린 수예요. 템포를 아낄 필요가 있습니다.",
    },
    "mistake_1": {
        "jun": "앗, 이건 실수였어요. 상대에게 좋은 기회를 줬네요.",
        "sora": "실수예요. 여기서 흐름이 상대 쪽으로 기울었습니다.",
    },
    "mistake_2": {
        "jun": "아쉬운 실수네요. 하지만 아직 충분히 만회할 수 있어요!",
        "sora": "뼈아픈 실수입니다. 상대의 반격을 경계해야 해요.",
    },
    "miss_1": {
        "jun": "아깝네요! 방금 훨씬 강력한 기회를 놓쳤어요.",
        "sora": "아쉽습니다. 결정적인 찬스를 그냥 지나쳤어요.",
    },
    "miss_2": {
        "jun": "조금만 더 봤으면 큰 이득이었는데, 아까워요!",
        "sora": "좋은 전술 기회를 놓쳤네요. 한 수 더 깊이 봐야 해요.",
    },
    "blunder_1": {
        "jun": "어이쿠, 큰 실수예요! 괜찮아요, 다시 차분히 점검해 봐요.",
        "sora": "치명적인 블런더입니다. 이 장면은 꼭 짚고 넘어가죠.",
    },
    "blunder_2": {
        "jun": "앗, 너무 아픈 블런더네요! 무르기로 다시 도전해 볼까요?",
        "sora": "큰 블런더예요. 상대에게 결정적인 빈틈을 내줬습니다.",
    },

    # ---- Negative diagnostics (13) ----
    "bad_allow_mate": {
        "jun": "위험해요! 상대에게 체크메이트 길을 열어 주고 말았어요.",
        "sora": "치명적이에요. 상대의 강제 메이트를 허용했습니다.",
    },
    "bad_miss_mate": {
        "jun": "아까워요! 방금 바로 체크메이트로 끝낼 수 있었어요.",
        "sora": "메이트를 놓쳤어요. 끝낼 수 있을 때 확실히 끝내야죠.",
    },
    "bad_stalemate": {
        "jun": "앗, 스테일메이트가 됐어요! 이길 수 있는 판이라 아쉽네요.",
        "sora": "스테일메이트네요. 상대 킹의 숨통을 너무 빨리 막았어요.",
    },
    "bad_hang_piece": {
        "jun": "어이쿠, 기물이 공짜로 잡히게 됐어요! 수비를 꼭 확인해요.",
        "sora": "기물을 그대로 내줬어요. 두기 전에 수비 상태를 확인하세요.",
    },
    "bad_bad_trade": {
        "jun": "손해 보는 교환이에요. 기물 가치를 한번 더 비교해 봐요.",
        "sora": "불리한 교환입니다. 기물 가치 계산이 어긋났어요.",
    },
    "bad_allow_fork": {
        "jun": "조심해요! 상대에게 포크 당할 자리를 내줬어요.",
        "sora": "포크를 허용했습니다. 두 기물이 동시에 노려지고 있어요.",
    },
    "bad_allow_pin": {
        "jun": "아쉬워요, 상대 핀에 걸려 기물이 묶이게 됐네요.",
        "sora": "핀을 허용했어요. 이제 기물이 자유롭게 움직이지 못합니다.",
    },
    "bad_allow_tactic": {
        "jun": "앗, 상대에게 날카로운 전술 반격을 허용하고 말았어요.",
        "sora": "전술적 빈틈을 보였어요. 상대의 반격이 매섭습니다.",
    },
    "bad_missed_capture": {
        "jun": "아깝네요! 잡을 수 있던 상대 기물을 그냥 놓쳤어요.",
        "sora": "공짜 기물을 놓쳤어요. 보드 전체를 넓게 보셔야 합니다.",
    },
    "bad_early_queen": {
        "jun": "퀸이 너무 일찍 나왔어요. 상대 기물들에게 쫓길 수 있어요.",
        "sora": "퀸 전개가 너무 빠릅니다. 템포를 뺏기기 쉬운 수예요.",
    },
    "bad_no_castle": {
        "jun": "킹이 아직 중앙에 있어요. 서둘러 캐슬링하는 게 안전해요.",
        "sora": "캐슬링이 늦어지고 있어요. 중앙의 킹은 아주 위험합니다.",
    },
    "bad_king_shield": {
        "jun": "킹 앞의 폰 방패가 약해졌어요. 킹 안전을 꼭 챙겨 주세요.",
        "sora": "킹 앞 방어가 헐거워졌어요. 공격의 빌미를 줬습니다.",
    },
    "bad_pos_drop": {
        "jun": "포지션이 조금 답답해졌어요. 기물 활동성을 다시 살려 봐요.",
        "sora": "포지션 점수가 떨어졌어요. 주도권을 내주는 수입니다.",
    },

    # ---- Coach moves (13) ----
    "coach_mate": {
        "jun": "체크메이트예요! 정말 좋은 승부였어요, 수고 많으셨어요.",
        "sora": "체크메이트입니다. 이 패턴을 꼭 기억해 두세요.",
    },
    "coach_slip_1": {
        "jun": "어라, 제가 살짝 빈틈을 보였네요! 지금이 기회예요!",
        "sora": "제가 조금 느슨하게 뒀군요. 이 빈틈을 놓치지 마세요.",
    },
    "coach_slip_2": {
        "jun": "앗, 제 실수예요! 날카롭게 응징해 보시겠어요?",
        "sora": "실수가 나왔네요. 지금 바로 반격할 수 있는지 보세요.",
    },
    "coach_book": {
        "jun": "저도 정석대로 응수할게요. 다음은 어떻게 두실 건가요?",
        "sora": "정석 응수입니다. 이제 본격적인 싸움을 시작하죠.",
    },
    "coach_check_1": {
        "jun": "체크예요! 킹을 안전하게 피하거나 막아 보세요.",
        "sora": "체크입니다. 침착하게 대응해 보세요.",
    },
    "coach_check_2": {
        "jun": "체크로 압박해 볼게요! 어떻게 대처하실지 궁금하네요.",
        "sora": "체크로 템포를 잡습니다. 최선의 방어를 찾아보세요.",
    },
    "coach_castle": {
        "jun": "저도 캐슬링으로 킹을 숨겼어요. 이제 중반전이네요!",
        "sora": "캐슬링으로 정비를 마쳤어요. 이제 본격적으로 움직이죠.",
    },
    "coach_fork": {
        "jun": "포크로 두 곳을 노려 봤어요! 피해를 최소화해 보세요.",
        "sora": "포크입니다. 어느 쪽을 지킬지 냉정하게 판단하세요.",
    },
    "coach_pin": {
        "jun": "핀으로 살짝 묶어 볼게요. 어떻게 풀어내실까요?",
        "sora": "핀으로 압박합니다. 묶인 기물을 주의하세요.",
    },
    "coach_threat": {
        "jun": "제가 작은 위협을 하나 걸었어요. 잘 보이시나요?",
        "sora": "위협을 걸었습니다. 제 의도를 먼저 읽어 보세요.",
    },
    "coach_capture": {
        "jun": "기물을 하나 잡았어요. 되잡을지, 반격할지 고민해 봐요!",
        "sora": "교환을 시도합니다. 기물 균형을 잘 계산하세요.",
    },
    "coach_idle_1": {
        "jun": "좋아요, 저는 이렇게 뒀어요. 이제 당신 차례예요!",
        "sora": "제 수는 끝났어요. 다음 계획을 실행해 보세요.",
    },
    "coach_idle_2": {
        "jun": "천천히 보셔도 괜찮아요. 어떤 수가 가장 좋아 보이나요?",
        "sora": "차례입니다. 보드의 약점을 먼저 살펴보세요.",
    },

    # ---- Hints, Retry/Undo, Review, Game Over (17) ----
    "hint1_mate": {
        "jun": "힌트 드릴게요! 상대 킹을 끝낼 수 있는 메이트가 보여요.",
        "sora": "힌트입니다. 강제 체크메이트 수순을 찾아보세요.",
    },
    "hint1_castle": {
        "jun": "먼저 킹의 안전을 챙겨 볼까요? 캐슬링이 좋아 보여요.",
        "sora": "킹을 안전하게 대피시킬 타이밍입니다. 캐슬링을 보세요.",
    },
    "hint1_hang": {
        "jun": "잠깐, 지금 위험에 처한 우리 기물이 있어요! 먼저 살펴봐요.",
        "sora": "공격받고 있는 우리 기물이 있습니다. 방어부터 확인하세요.",
    },
    "hint1_capture": {
        "jun": "이득을 볼 수 있는 잡기 수가 숨어 있어요! 한번 찾아볼까요?",
        "sora": "유리한 잡기 수가 보입니다. 기물 계산을 해 보세요.",
    },
    "hint1_develop": {
        "jun": "아직 쉬고 있는 기물을 꺼내 볼까요? 전개가 필요해요.",
        "sora": "전개되지 않은 기물을 활성화할 타이밍입니다.",
    },
    "hint1_general": {
        "jun": "가장 약한 칸과 활동적인 기물을 중심으로 살펴보세요!",
        "sora": "체크, 잡기, 위협 순서로 후보 수를 좁혀 보세요.",
    },
    "hint2_1": {
        "jun": "화살표로 표시해 드렸어요! 왜 이 수가 좋은지 느껴 보세요.",
        "sora": "정답 경로를 표시했어요. 그다음 수까지 함께 읽어 보세요.",
    },
    "hint2_2": {
        "jun": "보드 위의 화살표를 따라가 보세요! 딱 풀릴 거예요.",
        "sora": "화살표가 가리키는 수가 최선입니다. 의도를 파악해 보세요.",
    },
    "retry_1": {
        "jun": "좋아요! 방금 수를 되돌렸어요. 이번엔 더 멋지게 찾아 봐요!",
        "sora": "다시 기회를 드릴게요. 방금보다 날카로운 수를 찾아보세요.",
    },
    "undo_1": {
        "jun": "한 수 물렸어요! 차분하게 다른 길도 살펴볼까요?",
        "sora": "이전 국면으로 돌아왔어요. 다른 후보 수를 검토하죠.",
    },
    "review_intro": {
        "jun": "게임 리뷰를 시작할게요! 중요한 장면들을 함께 돌아봐요.",
        "sora": "복기를 시작합니다. 승부를 가른 핵심 장면을 짚어 보죠.",
    },
    "gameover_win_1": {
        "jun": "축하해요! 정말 멋진 승리였어요, 실력이 쑥쑥 늘고 있네요!",
        "sora": "승리를 축하합니다. 아주 깔끔하고 설득력 있는 경기였어요.",
    },
    "gameover_win_2": {
        "jun": "대단해요! 끝까지 집중해서 완승을 거두셨네요!",
        "sora": "완벽한 승리예요. 핵심 순간의 판단이 정확했습니다.",
    },
    "gameover_loss_1": {
        "jun": "아쉽지만 정말 잘 싸우셨어요! 복기하면 훨씬 강해질 거예요.",
        "sora": "이번엔 아쉽게 졌지만, 좋은 배움이 있었어요. 복기로 확인하죠.",
    },
    "gameover_loss_2": {
        "jun": "수고 많으셨어요! 패배에서 배우는 한 수가 가장 값지답니다.",
        "sora": "아쉬운 결과네요. 실수한 장면만 고쳐도 바로 달라질 거예요.",
    },
    "gameover_resign": {
        "jun": "기권하셨군요. 깔끔한 판단이에요! 리뷰로 포인트를 짚어 봐요.",
        "sora": "기권을 선택하셨네요. 결정적인 분기점을 바로 분석해 보죠.",
    },
    "gameover_draw": {
        "jun": "팽팽한 무승부예요! 끝까지 집중한 멋진 승부였어요.",
        "sora": "균형 잡힌 무승부입니다. 어느 쪽도 쉽게 무너지지 않았네요.",
    },
}


def is_valid_mp3(path: Path) -> bool:
    """Check that file exists, is > 5 KB, and starts with a valid MP3/ID3 header."""
    if not path.is_file():
        return False
    size = path.stat().st_size
    if size <= 5120:
        return False
    with path.open("rb") as f:
        header = f.read(4)
    if len(header) < 2:
        return False
    # ID3v2 tag ("ID3") or MPEG audio frame sync (11 set bits: 0xFF and top 3 bits of byte 1 == 0xE0)
    if header[:3] == b"ID3":
        return True
    if header[0] == 0xFF and (header[1] & 0xE0) == 0xE0:
        return True
    return False


async def synthesize_one(
    sem: asyncio.Semaphore,
    coach_key: str,
    clip_id: str,
    text: str,
    out_path: Path,
    force: bool,
) -> tuple[str, str, str, int]:
    """Synthesize a single clip with retry & atomic write."""
    if not force and is_valid_mp3(out_path):
        return (coach_key, clip_id, "skipped", out_path.stat().st_size)

    cfg = COACHES[coach_key]
    tmp_path = out_path.with_suffix(".mp3.tmp")
    last_err: Exception | None = None

    async with sem:
        for attempt in range(1, 5):
            try:
                communicate = edge_tts.Communicate(
                    text=text,
                    voice=cfg["voice"],
                    rate=cfg["rate"],
                    pitch=cfg["pitch"],
                )
                await communicate.save(str(tmp_path))
                if not is_valid_mp3(tmp_path):
                    size = tmp_path.stat().st_size if tmp_path.exists() else 0
                    raise RuntimeError(f"Invalid or tiny MP3 output ({size} bytes)")
                tmp_path.replace(out_path)
                return (coach_key, clip_id, "generated", out_path.stat().st_size)
            except Exception as exc:
                last_err = exc
                if tmp_path.exists():
                    try:
                        tmp_path.unlink()
                    except OSError:
                        pass
                if attempt < 4:
                    await asyncio.sleep(0.8 * (2 ** (attempt - 1)))

    raise RuntimeError(f"Failed {coach_key}/{clip_id} after 4 attempts: {last_err}")


def write_manifest() -> None:
    """Write src/voiceManifest.js exporting VOICE_IDS and VOICE_SET."""
    voice_ids = list(VOICE_SCRIPTS.keys())
    lines = [
        "// Auto-generated by scripts/generate-voice-bank.py — do not edit manually.",
        f"export const VOICE_IDS = {json.dumps(voice_ids, indent=2)};",
        "",
        "export const VOICE_SET = new Set(VOICE_IDS);",
        "",
    ]
    MANIFEST_PATH.write_text("\n".join(lines), encoding="utf-8")


async def main() -> int:
    parser = argparse.ArgumentParser(description="Generate Korean studio neural voice bank.")
    parser.add_argument("--force", action="store_true", help="Regenerate existing valid MP3 files")
    parser.add_argument("--concurrency", type=int, default=8, help="Max concurrent edge-tts requests")
    args = parser.parse_args()

    for coach_key in COACHES:
        (PUBLIC_VOICE_DIR / coach_key).mkdir(parents=True, exist_ok=True)

    sem = asyncio.Semaphore(max(1, args.concurrency))
    tasks = []
    for clip_id, texts in VOICE_SCRIPTS.items():
        for coach_key in COACHES:
            text = texts[coach_key]
            out_path = PUBLIC_VOICE_DIR / coach_key / f"{clip_id}.mp3"
            tasks.append(synthesize_one(sem, coach_key, clip_id, text, out_path, args.force))

    t0 = time.monotonic()
    print(f"Synthesizing {len(tasks)} clips ({len(VOICE_SCRIPTS)} IDs x {len(COACHES)} coaches) with concurrency={args.concurrency}...")

    results = await asyncio.gather(*tasks)
    elapsed = time.monotonic() - t0

    generated = sum(1 for _, _, status, _ in results if status == "generated")
    skipped = sum(1 for _, _, status, _ in results if status == "skipped")
    total_bytes = sum(size for _, _, _, size in results)

    write_manifest()

    print(
        f"Done in {elapsed:.1f}s — generated: {generated}, skipped: {skipped}, "
        f"total: {len(results)} clips ({total_bytes / (1024 * 1024):.2f} MB)"
    )
    print(f"Manifest written to {MANIFEST_PATH}")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
