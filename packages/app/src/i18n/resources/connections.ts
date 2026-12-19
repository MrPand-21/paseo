/** Settings → Connections. */
const en = {
  title: "Connections",
  unavailable: "Connect to this host to see its connections",
  unsupported: "Update this host to use connections",
  loadFailed: "Could not load connections: {{message}}",
  status: {
    notLinked: "Not linked",
    linking: "Linking...",
    linked: "Linked",
    error: "Error",
  },
};

type ConnectionsStrings = typeof en;

const ar: ConnectionsStrings = {
  title: "الاتصالات",
  unavailable: "اتصل بهذا المضيف لعرض اتصالاته",
  unsupported: "حدّث هذا المضيف لاستخدام الاتصالات",
  loadFailed: "تعذّر تحميل الاتصالات: {{message}}",
  status: {
    notLinked: "غير مرتبط",
    linking: "جارٍ الربط...",
    linked: "مرتبط",
    error: "خطأ",
  },
};

const es: ConnectionsStrings = {
  title: "Conexiones",
  unavailable: "Conéctate a este host para ver sus conexiones",
  unsupported: "Actualiza este host para usar conexiones",
  loadFailed: "No se pudieron cargar las conexiones: {{message}}",
  status: {
    notLinked: "Sin vincular",
    linking: "Vinculando...",
    linked: "Vinculado",
    error: "Error",
  },
};

const fr: ConnectionsStrings = {
  title: "Connexions",
  unavailable: "Connectez-vous à cet hôte pour voir ses connexions",
  unsupported: "Mettez à jour cet hôte pour utiliser les connexions",
  loadFailed: "Impossible de charger les connexions : {{message}}",
  status: {
    notLinked: "Non lié",
    linking: "Liaison...",
    linked: "Lié",
    error: "Erreur",
  },
};

const ja: ConnectionsStrings = {
  title: "接続",
  unavailable: "このホストに接続すると、接続を表示できます",
  unsupported: "接続を使用するには、このホストを更新してください",
  loadFailed: "接続を読み込めませんでした: {{message}}",
  status: {
    notLinked: "未リンク",
    linking: "リンク中...",
    linked: "リンク済み",
    error: "エラー",
  },
};

const ko: ConnectionsStrings = {
  title: "연결",
  unavailable: "연결을 보려면 이 호스트에 연결하세요",
  unsupported: "연결을 사용하려면 이 호스트를 업데이트하세요",
  loadFailed: "연결을 불러올 수 없습니다: {{message}}",
  status: {
    notLinked: "연결 안 됨",
    linking: "연결 중...",
    linked: "연결됨",
    error: "오류",
  },
};

const ptBR: ConnectionsStrings = {
  title: "Conexões",
  unavailable: "Conecte-se a este host para ver suas conexões",
  unsupported: "Atualize este host para usar conexões",
  loadFailed: "Não foi possível carregar as conexões: {{message}}",
  status: {
    notLinked: "Não vinculado",
    linking: "Vinculando...",
    linked: "Vinculado",
    error: "Erro",
  },
};

const ru: ConnectionsStrings = {
  title: "Подключения",
  unavailable: "Подключитесь к этому хосту, чтобы увидеть его подключения",
  unsupported: "Обновите этот хост, чтобы использовать подключения",
  loadFailed: "Не удалось загрузить подключения: {{message}}",
  status: {
    notLinked: "Не привязано",
    linking: "Привязка...",
    linked: "Привязано",
    error: "Ошибка",
  },
};

const zhCN: ConnectionsStrings = {
  title: "连接",
  unavailable: "连接到此主机以查看其连接",
  unsupported: "更新此主机以使用连接",
  loadFailed: "无法加载连接：{{message}}",
  status: {
    notLinked: "未关联",
    linking: "正在关联...",
    linked: "已关联",
    error: "错误",
  },
};

export const connections: Record<
  "en" | "ar" | "es" | "fr" | "ja" | "ko" | "pt-BR" | "ru" | "zh-CN",
  ConnectionsStrings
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
