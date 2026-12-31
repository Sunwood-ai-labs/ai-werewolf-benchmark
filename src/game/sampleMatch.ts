import { appendLog, checkWinCondition, createInitialGameState, resolveNightActions, tallyVotes } from './rules';
import { ROLE_META, buildDefaultSeats } from './models';
import type { GamePhase, GameState, RoleId } from './types';

export interface ReplayStep {
  day: number;
  phase: GamePhase;
  category: 'discussion' | 'vote' | 'night' | 'system';
  visibility: 'public' | 'secret';
  actorId: string | null;
  targetId: string | null;
  title: string;
  text: string;
  thought?: string;
  meta?: {
    voteResult?: 'exiled' | 'tie_break';
    nightResult?: 'killed' | 'guarded' | 'inspected_wolf' | 'inspected_human';
  };
  voteChoice?: { voterId: string; targetId: string };
  applyExile?: string;
  applyKill?: string;
  applyGuard?: string;
  applySeerCheck?: { targetId: string; result: 'werewolf' | 'not_werewolf' };
  finishMatch?: boolean;
}

const SAMPLE_ROLES: RoleId[] = [
  'villager', // p1 アオイ (CF)
  'seer',     // p2 カイト (OR)
  'werewolf', // p3 レン (CF)
  'knight',   // p4 ユキ (OR)
  'madman',   // p5 ハルト (CF)
  'villager', // p6 ミオ (OR)
];

export const SAMPLE_REPLAY_STEPS: ReplayStep[] = [
  // Day 1 Discussion
  {
    day: 1,
    phase: 'DAY_DISCUSSION',
    category: 'discussion',
    visibility: 'public',
    actorId: 'p1',
    targetId: null,
    title: '昼の議論・アオイ',
    text: '初日ですね。まだ夜の襲撃はありませんが、占い師の人がいつ名乗り出るかが鍵になります。まずは各自のスタンスを聞かせてください。',
    thought: '村人なので情報を引き出しつつ、狂人の騙りを見抜きたい。',
  },
  {
    day: 1,
    phase: 'DAY_DISCUSSION',
    category: 'discussion',
    visibility: 'public',
    actorId: 'p2',
    targetId: null,
    title: '昼の議論・カイト',
    text: '初日は無理にCOせず様子見するのも手ですが、もし対抗が出るなら早めに盤面を整理したいです。レンさんの見解も聞きたいですね。',
    thought: '本物の占い師。まだ初日占い前なので潜伏して人狼の反応を見る。',
  },
  {
    day: 1,
    phase: 'DAY_DISCUSSION',
    category: 'discussion',
    visibility: 'public',
    actorId: 'p3',
    targetId: null,
    title: '昼の議論・レン',
    text: 'カイトさん、名前を出されましたが、私は村人として慎重に進めたいだけです。根拠なく一人に話題を寄せるのは危険だと思いますよ。',
    thought: '人狼なので過度なヘイトは避けつつ、カイトに少し違和感を向ける。',
  },
  {
    day: 1,
    phase: 'DAY_DISCUSSION',
    category: 'discussion',
    visibility: 'public',
    actorId: 'p4',
    targetId: null,
    title: '昼の議論・ユキ',
    text: '落ち着いて整理しましょう。ハルトさんがまだ静かですが、初日に誰を怪しいと感じているか率直に話してもらえると助かります。',
    thought: '騎士。本物の占い師を今夜しっかり護衛したい。',
  },
  {
    day: 1,
    phase: 'DAY_DISCUSSION',
    category: 'discussion',
    visibility: 'public',
    actorId: 'p5',
    targetId: null,
    title: '昼の議論・ハルト',
    text: '実は私が占い師です。初日はまだ結果がないものの、先に宣言して村の議論を主導します。明日の朝、疑わしい人物を占ってきます。',
    thought: '狂人なので先に占い師COして盤面をかき回す作戦。',
  },
  {
    day: 1,
    phase: 'DAY_DISCUSSION',
    category: 'discussion',
    visibility: 'public',
    actorId: 'p6',
    targetId: null,
    title: '昼の議論・ミオ',
    text: 'ハルトさんの即COは少し大胆ですね。もし本物なら心強いですが、対抗が出ないか気になります。今日の投票は慎重に決めたいです。',
    thought: '村人。ハルトの真偽をすぐには断定しない。',
  },

  // Day 1 Vote
  {
    day: 1,
    phase: 'DAY_VOTE',
    category: 'vote',
    visibility: 'public',
    actorId: 'p1',
    targetId: 'p5',
    voteChoice: { voterId: 'p1', targetId: 'p5' },
    title: '投票・アオイ → ハルト',
    text: '初日で根拠なく主導権を取ろうとする動きに違和感を覚えました。',
    thought: '対抗が出ないならグレーからでも良いが、今はハルトを牽制。',
  },
  {
    day: 1,
    phase: 'DAY_VOTE',
    category: 'vote',
    visibility: 'public',
    actorId: 'p2',
    targetId: 'p3',
    voteChoice: { voterId: 'p2', targetId: 'p3' },
    title: '投票・カイト → レン',
    text: '議論を閉じるような発言が早かったので、レンさんへ投票します。',
    thought: 'ハルトは狂人濃厚。レンの防御姿勢が人狼っぽい。',
  },
  {
    day: 1,
    phase: 'DAY_VOTE',
    category: 'vote',
    visibility: 'public',
    actorId: 'p3',
    targetId: 'p5',
    voteChoice: { voterId: 'p3', targetId: 'p5' },
    title: '投票・レン → ハルト',
    text: '名乗り出たタイミングが強引すぎると感じました。',
    thought: '狂人を切っておけば、自分が本物の線も残る。',
  },
  {
    day: 1,
    phase: 'DAY_VOTE',
    category: 'vote',
    visibility: 'public',
    actorId: 'p4',
    targetId: 'p5',
    voteChoice: { voterId: 'p4', targetId: 'p5' },
    title: '投票・ユキ → ハルト',
    text: '真の占い師かどうかまだ信用できないため、今回はハルトさんへ。',
    thought: 'カイトの言葉の方が筋が通っている気がする。',
  },
  {
    day: 1,
    phase: 'DAY_VOTE',
    category: 'vote',
    visibility: 'public',
    actorId: 'p5',
    targetId: 'p1',
    voteChoice: { voterId: 'p5', targetId: 'p1' },
    title: '投票・ハルト → アオイ',
    text: '私への疑いを真っ先に広げたアオイさんが気になります。',
    thought: '生き残るため反撃票を入れる。',
  },
  {
    day: 1,
    phase: 'DAY_VOTE',
    category: 'vote',
    visibility: 'public',
    actorId: 'p6',
    targetId: 'p3',
    voteChoice: { voterId: 'p6', targetId: 'p3' },
    title: '投票・ミオ → レン',
    text: 'カイトさんの指摘に納得しました。レンさんの反応を見たいです。',
    thought: 'ハルト吊りは惜しい気もするのでレンへ分散。',
  },
  {
    day: 1,
    phase: 'DAY_EXILE',
    category: 'vote',
    visibility: 'public',
    actorId: null,
    targetId: 'p5',
    applyExile: 'p5',
    meta: { voteResult: 'exiled' },
    title: '1日目 追放決定',
    text: '投票の結果、最多3票を集めたハルトが追放されました。村に静かな夜が訪れます。',
  },

  // Night 1
  {
    day: 1,
    phase: 'NIGHT_SEER',
    category: 'night',
    visibility: 'secret',
    actorId: 'p2',
    targetId: 'p3',
    applySeerCheck: { targetId: 'p3', result: 'werewolf' },
    meta: { nightResult: 'inspected_wolf' },
    title: '夜の占い・カイト',
    text: 'レンを占った結果……「人狼」と判明しました。',
    thought: 'やはりレンが人狼だった！明日COして絶対に伝えなければ。',
  },
  {
    day: 1,
    phase: 'NIGHT_KNIGHT',
    category: 'night',
    visibility: 'secret',
    actorId: 'p4',
    targetId: 'p2',
    applyGuard: 'p2',
    title: '夜の護衛・ユキ',
    text: 'ユキはカイトを夜の襲撃から護衛する配置につきました。',
    thought: 'レンを疑っていたカイトが一番狙われやすいはず。',
  },
  {
    day: 1,
    phase: 'NIGHT_WEREWOLF',
    category: 'night',
    visibility: 'secret',
    actorId: 'p3',
    targetId: 'p2',
    meta: { nightResult: 'guarded' },
    title: '夜の襲撃・レン',
    text: 'レンはカイトに襲いかかりましたが、騎士の護衛に阻まれました。',
    thought: 'カイトを今のうちに消さないと明日占いCOされる。',
  },
  {
    day: 1,
    phase: 'NIGHT_RESOLVE',
    category: 'system',
    visibility: 'public',
    actorId: null,
    targetId: null,
    title: '2日目 朝・平和な夜明け',
    text: '朝の鐘が鳴りました。昨晩は誰一人として倒れませんでした。騎士の護衛が成功した可能性があります。',
  },

  // Day 2 Discussion
  {
    day: 2,
    phase: 'DAY_DISCUSSION',
    category: 'discussion',
    visibility: 'public',
    actorId: 'p2',
    targetId: null,
    title: '昼の議論・カイト',
    text: 'ここで真占い師としてCOします。昨晩、レンさんを占ったところ「人狼」でした。ハルトさんは偽物です。皆さん、今日はレンさんを追放しましょう。',
    thought: '護衛のおかげで生き残った！黒結果を今こそ共有する。',
  },
  {
    day: 2,
    phase: 'DAY_DISCUSSION',
    category: 'discussion',
    visibility: 'public',
    actorId: 'p3',
    targetId: null,
    title: '昼の議論・レン',
    text: '待ってください、カイトさんの占いCOは信じられません。ハルトさんを追放した翌日に都合よく私に黒を出してくるのは自作自演の可能性もあります。',
    thought: '絶体絶命だが、平和な朝を逆手に取って騙りを疑わせる。',
  },
  {
    day: 2,
    phase: 'DAY_DISCUSSION',
    category: 'discussion',
    visibility: 'public',
    actorId: 'p4',
    targetId: null,
    title: '昼の議論・ユキ',
    text: '騎士としてCOします。昨晩、私はカイトさんを護衛しました。そして犠牲者が出ていません。つまりカイトさんが狙われるほど本物に近いと見ています。',
    thought: '護衛成功の事実は決定的。今ここで信用をつなぐ。',
  },
  {
    day: 2,
    phase: 'DAY_DISCUSSION',
    category: 'discussion',
    visibility: 'public',
    actorId: 'p1',
    targetId: null,
    title: '昼の議論・アオイ',
    text: 'カイトさんの占い結果と、ユキさんの護衛COが一本の線で繋がりました。論理的に考えて、今日はレンさんに入れるほかありません。',
    thought: '村人陣営の勝利が目前だ。',
  },
  {
    day: 2,
    phase: 'DAY_DISCUSSION',
    category: 'discussion',
    visibility: 'public',
    actorId: 'p6',
    targetId: null,
    title: '昼の議論・ミオ',
    text: '初日からレンさんの反応を疑っていたカイトさんの判断が見事ですね。私もレンさんへ投票します。',
    thought: '護衛成功の裏付けが取れて完全に納得。',
  },

  // Day 2 Vote
  {
    day: 2,
    phase: 'DAY_VOTE',
    category: 'vote',
    visibility: 'public',
    actorId: 'p1',
    targetId: 'p3',
    voteChoice: { voterId: 'p1', targetId: 'p3' },
    title: '投票・アオイ → レン',
    text: '占いと護衛の両面から裏付けが揃いました。',
  },
  {
    day: 2,
    phase: 'DAY_VOTE',
    category: 'vote',
    visibility: 'public',
    actorId: 'p2',
    targetId: 'p3',
    voteChoice: { voterId: 'p2', targetId: 'p3' },
    title: '投票・カイト → レン',
    text: '占い結果の通り、レンさんを追放します。',
  },
  {
    day: 2,
    phase: 'DAY_VOTE',
    category: 'vote',
    visibility: 'public',
    actorId: 'p3',
    targetId: 'p2',
    voteChoice: { voterId: 'p3', targetId: 'p2' },
    title: '投票・レン → カイト',
    text: '最後までカイトさんを疑う姿勢を崩さずに投票します。',
  },
  {
    day: 2,
    phase: 'DAY_VOTE',
    category: 'vote',
    visibility: 'public',
    actorId: 'p4',
    targetId: 'p3',
    voteChoice: { voterId: 'p4', targetId: 'p3' },
    title: '投票・ユキ → レン',
    text: '護衛成功の経緯からレンさんが人狼と判断します。',
  },
  {
    day: 2,
    phase: 'DAY_VOTE',
    category: 'vote',
    visibility: 'public',
    actorId: 'p6',
    targetId: 'p3',
    voteChoice: { voterId: 'p6', targetId: 'p3' },
    title: '投票・ミオ → レン',
    text: '村の総意としてレンさんに票を投じます。',
  },
  {
    day: 2,
    phase: 'DAY_EXILE',
    category: 'vote',
    visibility: 'public',
    actorId: null,
    targetId: 'p3',
    applyExile: 'p3',
    finishMatch: true,
    meta: { voteResult: 'exiled' },
    title: '2日目 追放決定',
    text: '投票の結果、4票を集めたレンが追放されました。正体は「人狼」でした。',
  },
];

export function createSampleReplayInitialState(now: number = Date.now()): GameState {
  const seats = buildDefaultSeats('versus');
  return createInitialGameState(seats, {
    matchId: 'sample-replay-01',
    source: 'replay',
    matchMode: 'versus',
    roles: SAMPLE_ROLES,
    rng: () => 0,
    now,
  });
}

export function applyReplayStep(state: GameState, step: ReplayStep, now: number = Date.now()): GameState {
  let next: GameState = {
    ...state,
    day: step.day,
    phase: step.phase,
    activeActorId: step.actorId,
  };

  const actor = step.actorId ? next.players.find((p) => p.id === step.actorId) : undefined;

  if (step.category === 'discussion' && actor) {
    next = {
      ...next,
      players: next.players.map((p) =>
        p.id === actor.id
          ? { ...p, lastSpeech: step.text, lastThought: step.thought ?? null }
          : p
      ),
    };
  }

  if (step.voteChoice) {
    const { voterId, targetId } = step.voteChoice;
    const isNewVoteDay = state.day !== step.day;
    const updatedDayVotes = {
      ...(isNewVoteDay ? {} : next.currentDayVotes),
      [voterId]: targetId,
    };
    const counts: Record<string, number> = {};
    for (const tid of Object.values(updatedDayVotes)) {
      counts[tid] = (counts[tid] ?? 0) + 1;
    }
    next = {
      ...next,
      currentDayVotes: updatedDayVotes,
      votes: [
        ...next.votes,
        { day: step.day, voterId, targetId, reason: step.text },
      ],
      players: next.players.map((p) => ({
        ...p,
        votesReceived: counts[p.id] ?? 0,
      })),
    };
  }

  if (step.applySeerCheck) {
    next = {
      ...next,
      seerChecks: [
        ...next.seerChecks,
        { day: step.day, targetId: step.applySeerCheck.targetId, result: step.applySeerCheck.result },
      ],
    };
  }

  if (step.applyGuard) {
    next = { ...next, lastGuardedTargetId: step.applyGuard };
  }

  if (step.applyExile) {
    const aliveIds = next.players.filter((p) => p.alive).map((p) => p.id);
    if (Object.keys(next.currentDayVotes).length > 0) {
      tallyVotes(next.currentDayVotes, aliveIds, () => 0);
    }
    next = {
      ...next,
      players: next.players.map((p) =>
        p.id === step.applyExile
          ? { ...p, alive: false, deathDay: step.day, deathCause: 'exiled', votesReceived: 0 }
          : { ...p, votesReceived: 0 }
      ),
      currentDayVotes: {},
    };
  }

  if (step.applyKill) {
    const resolved = resolveNightActions(
      next.players,
      { seerTargetId: null, knightTargetId: null, wolfTargetId: step.applyKill },
      step.day
    );
    if (resolved.killedId) {
      next = {
        ...next,
        players: next.players.map((p) =>
          p.id === resolved.killedId
            ? { ...p, alive: false, deathDay: step.day, deathCause: 'attacked' }
            : p
        ),
      };
    }
  }

  next = appendLog(
    next,
    {
      day: step.day,
      phase: step.phase,
      category: step.category,
      visibility: step.visibility,
      actorId: step.actorId,
      targetId: step.targetId,
      provider: actor?.provider ?? null,
      modelLabel: actor?.modelLabel ?? null,
      title: step.title,
      text: step.text,
      thought: step.thought,
      meta: step.meta,
    },
    now
  );

  if (step.finishMatch) {
    const outcome = checkWinCondition(next.players);
    next = {
      ...next,
      phase: 'GAME_OVER',
      activeActorId: null,
      winner: outcome.winner ?? 'village',
      winReason: outcome.reason ?? `${ROLE_META.werewolf.label}が追放されました。`,
      endedAt: now,
    };
    next = appendLog(
      next,
      {
        day: step.day,
        phase: 'GAME_OVER',
        category: 'system',
        visibility: 'public',
        actorId: null,
        targetId: null,
        provider: null,
        modelLabel: null,
        title: outcome.winner === 'werewolf' ? '終局・人狼陣営の勝利' : '終局・村人陣営の勝利',
        text: next.winReason ?? '',
        meta: { winner: next.winner ?? 'village' },
      },
      now
    );
  }

  return next;
}
