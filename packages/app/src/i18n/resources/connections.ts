/** Settings → Connections. */
const en = {
  title: "Connections",
  unavailable: "Connect to this host to see its connections",
  unsupported: "Update this host to use connections",
  loadFailed: "Could not load connections: {{message}}",
  actionFailed: "Could not change the connection: {{message}}",
  actions: {
    link: "Link",
    unlink: "Unlink",
    cancel: "Cancel",
    save: "Save",
  },
  whatsapp: {
    scanHint: "In WhatsApp, open Linked devices, tap Link a device, then scan this code.",
    allowedLabel: "Who can message",
    allowedHint: "Numbers that may talk to your agents. Your own chat with yourself always works.",
    allowedPlaceholder: "+39 333 123 4567, +1 415 555 0100",
  },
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
  actionFailed: "تعذّر تغيير الاتصال: {{message}}",
  actions: {
    link: "ربط",
    unlink: "إلغاء الربط",
    cancel: "إلغاء",
    save: "حفظ",
  },
  whatsapp: {
    scanHint: "في واتساب، افتح الأجهزة المرتبطة، اضغط ربط جهاز، ثم امسح هذا الرمز.",
    allowedLabel: "من يمكنه المراسلة",
    allowedHint: "الأرقام المسموح لها بمخاطبة وكلائك. محادثتك مع نفسك تعمل دائمًا.",
    allowedPlaceholder: "+39 333 123 4567, +1 415 555 0100",
  },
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
  actionFailed: "No se pudo cambiar la conexión: {{message}}",
  actions: {
    link: "Vincular",
    unlink: "Desvincular",
    cancel: "Cancelar",
    save: "Guardar",
  },
  whatsapp: {
    scanHint:
      "En WhatsApp, abre Dispositivos vinculados, toca Vincular un dispositivo y escanea este código.",
    allowedLabel: "Quién puede escribir",
    allowedHint:
      "Números que pueden hablar con tus agentes. Tu chat contigo mismo siempre funciona.",
    allowedPlaceholder: "+39 333 123 4567, +1 415 555 0100",
  },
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
  actionFailed: "Impossible de modifier la connexion : {{message}}",
  actions: {
    link: "Associer",
    unlink: "Dissocier",
    cancel: "Annuler",
    save: "Enregistrer",
  },
  whatsapp: {
    scanHint:
      "Dans WhatsApp, ouvrez Appareils connectés, touchez Connecter un appareil, puis scannez ce code.",
    allowedLabel: "Qui peut écrire",
    allowedHint:
      "Numéros autorisés à parler à vos agents. Votre discussion avec vous-même fonctionne toujours.",
    allowedPlaceholder: "+39 333 123 4567, +1 415 555 0100",
  },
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
  actionFailed: "接続を変更できませんでした: {{message}}",
  actions: {
    link: "リンク",
    unlink: "リンク解除",
    cancel: "キャンセル",
    save: "保存",
  },
  whatsapp: {
    scanHint:
      "WhatsApp で「リンク済みデバイス」を開き、「デバイスをリンク」をタップして、このコードをスキャンします。",
    allowedLabel: "メッセージを送れる相手",
    allowedHint: "エージェントと話せる番号です。自分自身とのチャットは常に使えます。",
    allowedPlaceholder: "+39 333 123 4567, +1 415 555 0100",
  },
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
  actionFailed: "연결을 변경할 수 없습니다: {{message}}",
  actions: {
    link: "연결",
    unlink: "연결 해제",
    cancel: "취소",
    save: "저장",
  },
  whatsapp: {
    scanHint: "WhatsApp에서 연결된 기기를 열고 기기 연결을 누른 다음 이 코드를 스캔하세요.",
    allowedLabel: "메시지를 보낼 수 있는 사람",
    allowedHint: "에이전트와 대화할 수 있는 번호입니다. 나와의 채팅은 항상 작동합니다.",
    allowedPlaceholder: "+39 333 123 4567, +1 415 555 0100",
  },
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
  actionFailed: "Não foi possível alterar a conexão: {{message}}",
  actions: {
    link: "Vincular",
    unlink: "Desvincular",
    cancel: "Cancelar",
    save: "Salvar",
  },
  whatsapp: {
    scanHint:
      "No WhatsApp, abra Dispositivos conectados, toque em Conectar um dispositivo e escaneie este código.",
    allowedLabel: "Quem pode enviar mensagens",
    allowedHint:
      "Números que podem falar com seus agentes. Sua conversa com você mesmo sempre funciona.",
    allowedPlaceholder: "+39 333 123 4567, +1 415 555 0100",
  },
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
  actionFailed: "Не удалось изменить подключение: {{message}}",
  actions: {
    link: "Привязать",
    unlink: "Отвязать",
    cancel: "Отмена",
    save: "Сохранить",
  },
  whatsapp: {
    scanHint:
      "В WhatsApp откройте «Связанные устройства», нажмите «Привязка устройства» и отсканируйте этот код.",
    allowedLabel: "Кто может писать",
    allowedHint:
      "Номера, которым разрешено общаться с вашими агентами. Чат с самим собой работает всегда.",
    allowedPlaceholder: "+39 333 123 4567, +1 415 555 0100",
  },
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
  actionFailed: "无法更改连接：{{message}}",
  actions: {
    link: "关联",
    unlink: "取消关联",
    cancel: "取消",
    save: "保存",
  },
  whatsapp: {
    scanHint: "在 WhatsApp 中打开“已关联的设备”，点按“关联设备”，然后扫描此二维码。",
    allowedLabel: "谁可以发消息",
    allowedHint: "可以与你的智能体对话的号码。你与自己的聊天始终可用。",
    allowedPlaceholder: "+39 333 123 4567, +1 415 555 0100",
  },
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
