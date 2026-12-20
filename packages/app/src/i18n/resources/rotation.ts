/** Host settings → Providers → Account rotation. */
const en = {
  title: "Account rotation",
  enable: "Rotate accounts at a usage limit",
  enableHint: "An agent that reaches a limit continues on another account.",
  include: "Use {{account}} for rotation",
  changeFailed: "Could not save the change: {{message}}",
  usage: "{{window}} {{percent}}%",
  usageUnknown: "Usage unknown",
  heldUntil: "Held until {{time}}",
  waitingUntil: "{{count}} waiting until {{time}}",
  window: {
    fiveHour: "5-hour",
    weekly: "Weekly",
    weeklyModel: "Weekly model",
  },
};

type RotationStrings = typeof en;

const ar: RotationStrings = {
  title: "تدوير الحسابات",
  enable: "تدوير الحسابات عند بلوغ حد الاستخدام",
  enableHint: "الوكيل الذي يبلغ الحد يكمل عمله على حساب آخر.",
  include: "استخدام {{account}} في التدوير",
  changeFailed: "تعذر حفظ التغيير: {{message}}",
  usage: "{{window}} {{percent}}%",
  usageUnknown: "الاستخدام غير معروف",
  heldUntil: "موقوف حتى {{time}}",
  waitingUntil: "في الانتظار: {{count}} حتى {{time}}",
  window: {
    fiveHour: "5 ساعات",
    weekly: "أسبوعي",
    weeklyModel: "أسبوعي للنموذج",
  },
};

const es: RotationStrings = {
  title: "Rotación de cuentas",
  enable: "Rotar cuentas al alcanzar un límite de uso",
  enableHint: "Un agente que alcanza un límite continúa en otra cuenta.",
  include: "Usar {{account}} en la rotación",
  changeFailed: "No se pudo guardar el cambio: {{message}}",
  usage: "{{window}} {{percent}} %",
  usageUnknown: "Uso desconocido",
  heldUntil: "En pausa hasta {{time}}",
  waitingUntil: "En espera: {{count}}, hasta {{time}}",
  window: {
    fiveHour: "5 horas",
    weekly: "Semanal",
    weeklyModel: "Semanal por modelo",
  },
};

const fr: RotationStrings = {
  title: "Rotation des comptes",
  enable: "Changer de compte à une limite d’utilisation",
  enableHint: "Un agent qui atteint une limite continue sur un autre compte.",
  include: "Utiliser {{account}} pour la rotation",
  changeFailed: "Impossible d’enregistrer la modification : {{message}}",
  usage: "{{window}} {{percent}} %",
  usageUnknown: "Utilisation inconnue",
  heldUntil: "En pause jusqu’à {{time}}",
  waitingUntil: "En attente : {{count}}, jusqu’à {{time}}",
  window: {
    fiveHour: "5 heures",
    weekly: "Hebdomadaire",
    weeklyModel: "Hebdomadaire par modèle",
  },
};

const ja: RotationStrings = {
  title: "アカウントのローテーション",
  enable: "使用量の上限でアカウントを切り替える",
  enableHint: "上限に達したエージェントは別のアカウントで続行します。",
  include: "{{account}} をローテーションに使う",
  changeFailed: "変更を保存できませんでした: {{message}}",
  usage: "{{window}} {{percent}}%",
  usageUnknown: "使用量不明",
  heldUntil: "{{time}} まで保留",
  waitingUntil: "待機中: {{count}}（{{time}} まで）",
  window: {
    fiveHour: "5時間",
    weekly: "週間",
    weeklyModel: "週間（モデル別）",
  },
};

const ko: RotationStrings = {
  title: "계정 순환",
  enable: "사용량 한도에서 계정 전환",
  enableHint: "한도에 도달한 에이전트는 다른 계정에서 계속합니다.",
  include: "{{account}}을(를) 순환에 사용",
  changeFailed: "변경 사항을 저장할 수 없습니다: {{message}}",
  usage: "{{window}} {{percent}}%",
  usageUnknown: "사용량 알 수 없음",
  heldUntil: "{{time}}까지 보류",
  waitingUntil: "대기 중: {{count}}, {{time}}까지",
  window: {
    fiveHour: "5시간",
    weekly: "주간",
    weeklyModel: "주간(모델별)",
  },
};

const ptBR: RotationStrings = {
  title: "Rotação de contas",
  enable: "Alternar contas ao atingir um limite de uso",
  enableHint: "Um agente que atinge um limite continua em outra conta.",
  include: "Usar {{account}} na rotação",
  changeFailed: "Não foi possível salvar a alteração: {{message}}",
  usage: "{{window}} {{percent}}%",
  usageUnknown: "Uso desconhecido",
  heldUntil: "Em pausa até {{time}}",
  waitingUntil: "Aguardando: {{count}}, até {{time}}",
  window: {
    fiveHour: "5 horas",
    weekly: "Semanal",
    weeklyModel: "Semanal por modelo",
  },
};

const ru: RotationStrings = {
  title: "Ротация аккаунтов",
  enable: "Переключать аккаунты при достижении лимита",
  enableHint: "Агент, достигший лимита, продолжает работу на другом аккаунте.",
  include: "Использовать {{account}} для ротации",
  changeFailed: "Не удалось сохранить изменение: {{message}}",
  usage: "{{window}} {{percent}} %",
  usageUnknown: "Использование неизвестно",
  heldUntil: "Приостановлен до {{time}}",
  waitingUntil: "В ожидании: {{count}}, до {{time}}",
  window: {
    fiveHour: "5 часов",
    weekly: "Неделя",
    weeklyModel: "Неделя по модели",
  },
};

const zhCN: RotationStrings = {
  title: "账号轮换",
  enable: "达到用量上限时轮换账号",
  enableHint: "达到上限的智能体会在另一个账号上继续。",
  include: "将 {{account}} 用于轮换",
  changeFailed: "无法保存更改：{{message}}",
  usage: "{{window}}：{{percent}}%",
  usageUnknown: "用量未知",
  heldUntil: "暂停至 {{time}}",
  waitingUntil: "等待中：{{count}}，至 {{time}}",
  window: {
    fiveHour: "5 小时",
    weekly: "每周",
    weeklyModel: "每周（按模型）",
  },
};

export const rotation: Record<
  "en" | "ar" | "es" | "fr" | "ja" | "ko" | "pt-BR" | "ru" | "zh-CN",
  RotationStrings
> = {
  en,
  ar,
  es,
  fr,
  ja,
  ko,
  "pt-BR": ptBR,
  ru,
  "zh-CN": zhCN,
};
