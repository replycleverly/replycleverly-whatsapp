/**
 * Marketing STARTER templates: ready-made wording to begin from, in ten languages.
 * PURE (type-only imports).
 *
 * IMPORTANT, and shown to the user: these are NOT pre-approved. Meta's own template
 * library contains only utility / authentication templates, so every marketing
 * template - including these - is reviewed by Meta after submission. A starter just
 * saves the typing: it fills the template wizard, which the user then edits and submits.
 * The wording is a sensible draft; a native speaker should read it before submitting.
 */
import type { WaTemplateForm } from "./template-schema";

export const STARTER_LANGUAGES = [
  { code: "en", label: "English" },
  { code: "ar", label: "Arabic" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "pt_BR", label: "Portuguese (Brazil)" },
  { code: "de", label: "German" },
  { code: "tr", label: "Turkish" },
  { code: "id", label: "Indonesian" },
  { code: "hi", label: "Hindi" },
  { code: "ur", label: "Urdu" },
] as const;

type Copy = Record<(typeof STARTER_LANGUAGES)[number]["code"], string>;

export type StarterLang = keyof Copy;

export type Starter = {
  id: string;
  title: string;
  description: string;
  /** Filter chips in the library: offers, seasonal, loyalty, winback, launches, reminders, events, feedback. */
  tags: string[];
  /** Example values, in the order of {{1}}, {{2}}, ... (Meta requires examples). */
  samples: string[];
  /** Languages written for this starter (English is always there). */
  body: Partial<Copy> & { en: string };
  /** A limited-time offer starter: the headline per language and the example offer code. */
  lto?: Partial<Copy> & { en: string };
  code?: string;
  /**
   * A carousel starter: swipeable picture cards under the message. The starter fills in the message and
   * each card's button; the pictures themselves are uploaded in the template builder (Meta needs a sample).
   */
  carousel?: { /** Card media; every card is the same kind. Default "image". */ media?: "image" | "video"; cards: { button: Partial<Copy> & { en: string }; url: string }[] };
};

export const STARTER_TAGS = [
  { id: "offers", label: "Offers" },
  { id: "seasonal", label: "Seasonal" },
  { id: "loyalty", label: "Loyalty" },
  { id: "winback", label: "Win-back" },
  { id: "launches", label: "Launches" },
  { id: "reminders", label: "Reminders" },
  { id: "events", label: "Events" },
  { id: "feedback", label: "Feedback" },
  { id: "carousel", label: "Carousel" },
] as const;

export const STARTERS: Starter[] = [
  {
    id: "seasonal_offer",
    title: "Seasonal offer",
    tags: ["offers", "seasonal"],
    description: "Announce a limited-time discount for a season or occasion.",
    samples: ["Sara", "Summer", "20%", "Friday"],
    body: {
      en: "Hi {{1}}, our {{2}} offer is here! Enjoy {{3}} off until {{4}}. Visit us soon.",
      ar: "مرحباً {{1}}، عرض {{2}} وصل إلى متجرنا! استمتع بخصم {{3}} على جميع مشترياتك حتى {{4}}. نتطلع لزيارتك قريباً.",
      es: "Hola {{1}}, ¡ya llegó nuestra oferta de {{2}}! Disfruta {{3}} de descuento hasta el {{4}}. Te esperamos.",
      fr: "Bonjour {{1}}, notre offre {{2}} est arrivée ! Profitez de {{3}} de réduction jusqu'au {{4}}. À bientôt !",
      pt_BR: "Olá {{1}}, nossa oferta de {{2}} chegou! Aproveite {{3}} de desconto até {{4}}. Esperamos você.",
      de: "Hallo {{1}}, unser {{2}}-Angebot ist da! Sichern Sie sich {{3}} Rabatt bis {{4}}. Wir freuen uns auf Sie.",
      tr: "Merhaba {{1}}, {{2}} kampanyamız mağazamızda başladı! {{4}} tarihine kadar tüm alışverişlerinizde {{3}} indirimden yararlanın. Sizi bekliyoruz.",
      id: "Halo {{1}}, penawaran {{2}} kami telah tiba! Nikmati diskon {{3}} hingga {{4}}. Kami menunggu Anda.",
      hi: "नमस्ते {{1}}, हमारा {{2}} ऑफ़र आ गया है! {{4}} तक {{3}} की छूट पाएँ। हम आपका इंतज़ार कर रहे हैं।",
      ur: "السلام علیکم {{1}}، ہمارا {{2}} آفر آ گیا ہے! {{4}} تک {{3}} رعایت حاصل کریں۔ ہمیں آپ کا انتظار ہے۔",
    },
  },
  {
    id: "new_arrivals",
    title: "New arrivals",
    tags: ["launches"],
    description: "Tell customers new products have just landed.",
    samples: ["Sara", "our store"],
    body: {
      en: "Hi {{1}}, new arrivals have just landed at {{2}}. Be the first to take a look!",
      ar: "مرحباً {{1}}، وصلت منتجات جديدة إلى {{2}}. كن أول من يطّلع عليها!",
      es: "Hola {{1}}, ya llegaron las novedades a {{2}}. ¡Sé el primero en verlas!",
      fr: "Bonjour {{1}}, les nouveautés viennent d'arriver chez {{2}}. Soyez les premiers à les découvrir !",
      pt_BR: "Olá {{1}}, as novidades acabaram de chegar na {{2}}. Seja o primeiro a conferir!",
      de: "Hallo {{1}}, die Neuheiten sind gerade bei {{2}} eingetroffen. Schauen Sie als Erste vorbei!",
      tr: "Merhaba {{1}}, yeni ürünler {{2}} mağazasında. İlk görenlerden olun!",
      id: "Halo {{1}}, produk baru baru saja tiba di {{2}}. Jadilah yang pertama melihatnya!",
      hi: "नमस्ते {{1}}, {{2}} पर नई चीज़ें अभी आई हैं। सबसे पहले देखने वाले बनें!",
      ur: "السلام علیکم {{1}}، {{2}} پر نئی اشیاء ابھی آئی ہیں۔ سب سے پہلے دیکھنے والے بنیں!",
    },
  },
  {
    id: "win_back",
    title: "We miss you",
    tags: ["winback", "offers"],
    description: "Bring back customers who haven't visited in a while.",
    samples: ["Sara", "15%", "30 November"],
    body: {
      en: "Hi {{1}}, we miss you! Enjoy {{2}} off your next visit, valid until {{3}}. See you soon.",
      ar: "مرحباً {{1}}، اشتقنا إليك! استمتع بخصم {{2}} على زيارتك القادمة حتى {{3}}. نراك قريباً.",
      es: "Hola {{1}}, ¡te extrañamos! Disfruta {{2}} de descuento en tu próxima visita, válido hasta el {{3}}. Hasta pronto.",
      fr: "Bonjour {{1}}, vous nous manquez ! Profitez de {{2}} de réduction lors de votre prochaine visite, valable jusqu'au {{3}}. À bientôt.",
      pt_BR: "Olá {{1}}, sentimos sua falta! Aproveite {{2}} de desconto na sua próxima visita, válido até {{3}}. Até breve.",
      de: "Hallo {{1}}, wir vermissen Sie! Genießen Sie {{2}} Rabatt bei Ihrem nächsten Besuch, gültig bis {{3}}. Bis bald.",
      tr: "Merhaba {{1}}, sizi özledik! Bir sonraki ziyaretinizde {{2}} indirim, {{3}} tarihine kadar geçerli. Görüşmek üzere.",
      id: "Halo {{1}}, kami merindukan Anda! Nikmati diskon {{2}} untuk kunjungan berikutnya, berlaku hingga {{3}}. Sampai jumpa.",
      hi: "नमस्ते {{1}}, हमें आपकी याद आती है! अगली विज़िट पर {{2}} की छूट पाएँ, {{3}} तक मान्य। जल्द मिलते हैं।",
      ur: "السلام علیکم {{1}}، ہمیں آپ کی یاد آتی ہے! اگلی وزٹ پر {{2}} رعایت حاصل کریں، {{3}} تک قابل استعمال۔ جلد ملتے ہیں۔",
    },
  },
  {
    id: "flash_sale",
    title: "Flash sale (countdown)",
    description: "A limited-time offer with an expiry countdown and a copy-code button.",
    tags: ["offers"],
    samples: ["Sara", "FLASH20", "20%"],
    lto: { en: "Flash sale!", ar: "تخفيضات خاطفة!", es: "¡Venta flash!", fr: "Vente flash !" },
    code: "FLASH20",
    body: {
      en: "Hi {{1}}, our flash sale is on! Use code {{2}} to get {{3}} off your order, today only.",
      ar: "مرحباً {{1}}، بدأت تخفيضاتنا الخاطفة! استخدم الرمز {{2}} للحصول على خصم {{3}} على طلبك، اليوم فقط.",
      es: "Hola {{1}}, ¡empezó nuestra venta flash! Usa el código {{2}} y obtén {{3}} de descuento en tu pedido, solo hoy.",
      fr: "Bonjour {{1}}, notre vente flash est lancée ! Utilisez le code {{2}} pour obtenir {{3}} de réduction sur votre commande, aujourd'hui seulement.",
    },
  },
  {
    id: "eid_greeting",
    title: "Eid greeting offer",
    description: "Warm Eid wishes with a special offer for the family.",
    tags: ["seasonal", "offers"],
    samples: ["Sara", "20%", "our stores", "Sunday"],
    body: {
      en: "Eid Mubarak {{1}}! Celebrate with {{2}} off everything at {{3}} until {{4}}. Wishing you and your family a joyful Eid.",
      ar: "عيد مبارك {{1}}! احتفل معنا بخصم {{2}} على جميع المنتجات في {{3}} حتى {{4}}. نتمنى لك ولعائلتك عيداً سعيداً.",
      es: "¡Eid Mubarak {{1}}! Celebra con {{2}} de descuento en todo en {{3}} hasta el {{4}}. Te deseamos a ti y a tu familia un Eid lleno de alegría.",
      fr: "Eid Mubarak {{1}} ! Célébrez avec {{2}} de réduction sur tout chez {{3}} jusqu'au {{4}}. Nous vous souhaitons, à vous et votre famille, un Aïd joyeux.",
    },
  },
  {
    id: "ramadan_special",
    title: "Ramadan special",
    description: "Share your Ramadan menu or Iftar deal.",
    tags: ["seasonal", "offers"],
    samples: ["Sara", "15%", "30 March"],
    body: {
      en: "Ramadan Kareem {{1}}! Enjoy our special Ramadan menu and {{2}} off every Iftar order until {{3}}. We wish you a blessed month.",
      ar: "رمضان كريم {{1}}! استمتع بقائمة رمضان الخاصة وخصم {{2}} على كل طلبات الإفطار حتى {{3}}. نتمنى لك شهراً مباركاً.",
      es: "Ramadan Kareem {{1}}. Disfruta de nuestro menú especial de Ramadán y {{2}} de descuento en cada pedido de Iftar hasta el {{3}}. Te deseamos un mes bendecido.",
      fr: "Ramadan Kareem {{1}} ! Profitez de notre menu spécial Ramadan et de {{2}} de réduction sur chaque commande d'Iftar jusqu'au {{3}}. Nous vous souhaitons un mois béni.",
    },
  },
  {
    id: "weekend_sale",
    title: "Weekend sale",
    description: "A simple weekend promotion.",
    tags: ["offers"],
    samples: ["Sara", "25%", "Sunday"],
    body: {
      en: "Hi {{1}}, this weekend only: enjoy {{2}} off in store and online until {{3}}. See you there!",
      ar: "مرحباً {{1}}، في نهاية هذا الأسبوع فقط: استمتع بخصم {{2}} في المتجر وعبر الإنترنت حتى {{3}}. نراك قريباً!",
      es: "Hola {{1}}, solo este fin de semana: disfruta {{2}} de descuento en tienda y en línea hasta el {{3}}. ¡Te esperamos!",
      fr: "Bonjour {{1}}, ce week-end seulement : profitez de {{2}} de réduction en magasin et en ligne jusqu'au {{3}}. À très vite !",
    },
  },
  {
    id: "loyalty_points",
    title: "Loyalty reward",
    description: "Remind customers about points they can redeem.",
    tags: ["loyalty"],
    samples: ["Sara", "250", "31 December"],
    body: {
      en: "Hi {{1}}, you have {{2}} reward points waiting for you. Redeem them on your next visit before {{3}}. Thank you for being with us.",
      ar: "مرحباً {{1}}، لديك {{2}} نقطة مكافآت بانتظارك. استبدلها في زيارتك القادمة قبل {{3}}. شكراً لوجودك معنا.",
      es: "Hola {{1}}, tienes {{2}} puntos de recompensa esperándote. Canjéalos en tu próxima visita antes del {{3}}. Gracias por estar con nosotros.",
      fr: "Bonjour {{1}}, vous avez {{2}} points de fidélité qui vous attendent. Utilisez-les lors de votre prochaine visite avant le {{3}}. Merci de votre fidélité.",
    },
  },
  {
    id: "birthday_treat",
    title: "Birthday treat",
    description: "A little gift on the customer's birthday.",
    tags: ["loyalty"],
    samples: ["Sara", "dessert"],
    body: {
      en: "Happy birthday {{1}}! Enjoy a free {{2}} on us when you visit this week. Just show this message at the counter.",
      ar: "عيد ميلاد سعيد {{1}}! استمتع بـ{{2}} مجاناً منّا عند زيارتك هذا الأسبوع. فقط أظهر هذه الرسالة عند الكاشير.",
      es: "¡Feliz cumpleaños {{1}}! Disfruta de un {{2}} gratis de nuestra parte cuando nos visites esta semana. Solo muestra este mensaje en el mostrador.",
      fr: "Joyeux anniversaire {{1}} ! Profitez d'un {{2}} offert par nos soins lors de votre visite cette semaine. Montrez simplement ce message au comptoir.",
    },
  },
  {
    id: "back_in_stock",
    title: "Back in stock",
    description: "Tell customers a popular item is available again.",
    tags: ["launches"],
    samples: ["Sara", "the blue jacket"],
    body: {
      en: "Good news {{1}}! {{2}} is back in stock. Order today before it sells out again.",
      ar: "أخبار سارة {{1}}! عاد {{2}} إلى المخزون. اطلبه اليوم قبل أن ينفد مرة أخرى.",
      es: "¡Buenas noticias {{1}}! {{2}} vuelve a estar disponible. Haz tu pedido hoy antes de que se agote otra vez.",
      fr: "Bonne nouvelle {{1}} ! {{2}} est de nouveau en stock. Commandez dès aujourd'hui avant qu'il ne soit à nouveau épuisé.",
    },
  },
  {
    id: "cart_reminder",
    title: "Cart reminder",
    description: "Nudge customers who left items in their cart.",
    tags: ["reminders", "offers"],
    samples: ["Sara", "10%"],
    body: {
      en: "Hi {{1}}, you left some items in your cart. Complete your order today and enjoy {{2}} off. We saved everything for you.",
      ar: "مرحباً {{1}}، تركت بعض المنتجات في سلتك. أكمل طلبك اليوم واستمتع بخصم {{2}}. حفظنا لك كل شيء.",
      es: "Hola {{1}}, dejaste algunos artículos en tu carrito. Completa tu pedido hoy y disfruta {{2}} de descuento. Guardamos todo para ti.",
      fr: "Bonjour {{1}}, vous avez laissé des articles dans votre panier. Finalisez votre commande aujourd'hui et profitez de {{2}} de réduction. Nous avons tout gardé pour vous.",
    },
  },
  {
    id: "event_invite",
    title: "Event invitation",
    description: "Invite customers to an opening, workshop or launch.",
    tags: ["events"],
    samples: ["Sara", "our grand opening", "Friday at 6 pm"],
    body: {
      en: "Hi {{1}}, you are invited to {{2}} on {{3}}. We would love to see you there. Reply YES to confirm your seat.",
      ar: "مرحباً {{1}}، أنت مدعو إلى {{2}} يوم {{3}}. يسعدنا حضورك. رد بكلمة نعم لتأكيد مقعدك.",
      es: "Hola {{1}}, estás invitado a {{2}} el {{3}}. Nos encantaría verte allí. Responde SÍ para confirmar tu lugar.",
      fr: "Bonjour {{1}}, vous êtes invité à {{2}} le {{3}}. Nous serions ravis de vous y voir. Répondez OUI pour confirmer votre place.",
    },
  },
  {
    id: "feedback_request",
    title: "Quick feedback",
    description: "Ask how the visit went with a 1 to 5 rating.",
    tags: ["feedback"],
    samples: ["Sara", "our café"],
    body: {
      en: "Hi {{1}}, thank you for visiting {{2}}. We would love to hear what you think. Reply with a rating from 1 to 5.",
      ar: "مرحباً {{1}}، شكراً لزيارتك {{2}}. يسعدنا معرفة رأيك. أرسل تقييماً من 1 إلى 5.",
      es: "Hola {{1}}, gracias por visitar {{2}}. Nos encantaría conocer tu opinión. Responde con una valoración del 1 al 5.",
      fr: "Bonjour {{1}}, merci d'avoir visité {{2}}. Nous aimerions connaître votre avis. Répondez avec une note de 1 à 5.",
    },
  },
  {
    id: "refer_a_friend",
    title: "Refer a friend",
    description: "Reward customers who bring a friend.",
    tags: ["loyalty", "offers"],
    samples: ["Sara", "our shop", "10%"],
    body: {
      en: "Hi {{1}}, love {{2}}? Refer a friend and you both get {{3}} off your next order. Just ask them to mention your name.",
      ar: "مرحباً {{1}}، هل تحب {{2}}؟ ادعُ صديقاً وسيحصل كلاكما على خصم {{3}} على الطلب القادم. فقط اطلب منه ذكر اسمك.",
      es: "Hola {{1}}, ¿te encanta {{2}}? Recomienda a un amigo y los dos obtienen {{3}} de descuento en el próximo pedido. Solo pídele que mencione tu nombre.",
      fr: "Bonjour {{1}}, vous aimez {{2}} ? Parrainez un ami et vous obtenez tous les deux {{3}} de réduction sur votre prochaine commande. Il suffit qu'il mentionne votre nom.",
    },
  },
  {
    id: "vip_early_access",
    title: "VIP early access",
    description: "Give your best customers a head start on a sale.",
    tags: ["loyalty", "offers"],
    samples: ["Sara", "winter", "Thursday"],
    body: {
      en: "Hi {{1}}, as one of our VIP customers you get early access to our {{2}} sale starting {{3}}. Shop before everyone else.",
      ar: "مرحباً {{1}}، بصفتك أحد عملائنا المميزين تحصل على وصول مبكر لتخفيضات {{2}} التي تبدأ {{3}}. تسوّق قبل الجميع.",
      es: "Hola {{1}}, como cliente VIP tienes acceso anticipado a nuestras rebajas de {{2}} a partir del {{3}}. Compra antes que nadie.",
      fr: "Bonjour {{1}}, en tant que client VIP, vous bénéficiez d'un accès anticipé à nos soldes de {{2}} dès {{3}}. Achetez avant tout le monde.",
    },
  },
  {
    id: "new_arrivals_carousel",
    title: "New arrivals (carousel)",
    tags: ["launches", "carousel"],
    description: "Show your newest products as swipeable picture cards, each with a Shop now button.",
    samples: ["Sara", "our store"],
    body: {
      en: "Hi {{1}}, our newest pieces have just arrived at {{2}}. Swipe to take a look!",
      ar: "مرحباً {{1}}، وصلت أحدث منتجاتنا إلى {{2}}. مرر لتتعرف عليها!",
      es: "Hola {{1}}, nuestras novedades acaban de llegar a {{2}}. ¡Desliza para verlas!",
      fr: "Bonjour {{1}}, nos nouveautés viennent d'arriver chez {{2}}. Faites défiler pour les découvrir !",
    },
    carousel: {
      cards: [1, 2, 3].map(() => ({ button: { en: "Shop now", ar: "تسوّق الآن", es: "Comprar ahora", fr: "Acheter" }, url: "https://yourshop.com/new" })),
    },
  },
  {
    id: "best_sellers_carousel",
    title: "Best sellers (carousel)",
    tags: ["offers", "carousel"],
    description: "Feature your most popular products as picture cards people can swipe through.",
    samples: ["Sara"],
    body: {
      en: "Hi {{1}}, here are our best sellers this month. Swipe to find your favourite!",
      ar: "مرحباً {{1}}، إليك أكثر منتجاتنا مبيعاً هذا الشهر. مرر لتجد المنتج المفضل لديك!",
      es: "Hola {{1}}, estos son nuestros más vendidos de este mes. ¡Desliza y encuentra tu favorito!",
      fr: "Bonjour {{1}}, voici nos meilleures ventes du mois. Faites défiler pour trouver votre préféré !",
    },
    carousel: {
      cards: [1, 2, 3].map(() => ({ button: { en: "View", ar: "عرض", es: "Ver", fr: "Voir" }, url: "https://yourshop.com/best-sellers" })),
    },
  },
  {
    id: "product_launch_carousel",
    title: "Product launch (carousel)",
    tags: ["launches", "carousel"],
    description: "Introduce a new product or collection with swipeable video cards and a Learn more button.",
    samples: ["Sara", "collection"],
    body: {
      en: "Hi {{1}}, meet our new {{2}}! Swipe through the videos to see it in action.",
      ar: "مرحباً {{1}}، تعرّف على {{2}} الجديدة! مرر بين مقاطع الفيديو لتراها عن قرب.",
      es: "Hola {{1}}, ¡conoce nuestra nueva {{2}}! Desliza por los videos para verla en acción.",
      fr: "Bonjour {{1}}, découvrez notre nouvelle {{2}} ! Faites défiler les vidéos pour la voir en action.",
    },
    carousel: {
      media: "video",
      cards: [1, 2, 3].map(() => ({ button: { en: "Learn more", ar: "اعرف المزيد", es: "Más información", fr: "En savoir plus" }, url: "https://yourshop.com/launch" })),
    },
  },
  {
    id: "back_in_stock_carousel",
    title: "Back in stock (carousel)",
    tags: ["launches", "carousel"],
    description: "Tell customers the products they wanted are available again, as picture cards with an Order now button.",
    samples: ["Sara"],
    body: {
      en: "Hi {{1}}, good news: the items you were waiting for are back in stock. Swipe to grab yours before they sell out!",
      ar: "مرحباً {{1}}، خبر سار: المنتجات التي كنت تنتظرها عادت إلى المخزون. مرر لتحصل على منتجك قبل نفاد الكمية!",
      es: "Hola {{1}}, buenas noticias: los productos que esperabas vuelven a estar disponibles. ¡Desliza y consigue el tuyo antes de que se agoten!",
      fr: "Bonjour {{1}}, bonne nouvelle : les articles que vous attendiez sont de nouveau en stock. Faites défiler pour prendre le vôtre avant qu'ils ne partent !",
    },
    carousel: {
      cards: [1, 2, 3].map(() => ({ button: { en: "Order now", ar: "اطلب الآن", es: "Pedir ahora", fr: "Commander" }, url: "https://yourshop.com/back-in-stock" })),
    },
  },
  {
    id: "thank_you",
    title: "Thank you for your purchase",
    tags: ["loyalty", "feedback"],
    description: "A warm thank-you after a purchase that invites feedback.",
    samples: ["Sara", "our store"],
    body: {
      en: "Hi {{1}}, thank you for shopping at {{2}}! We hope you love your purchase. Tell us if there is anything we can do better.",
      ar: "مرحباً {{1}}، شكراً لتسوقك من {{2}}! نأمل أن ينال مشترياتك إعجابك. أخبرنا إن كان بإمكاننا تحسين أي شيء.",
      es: "Hola {{1}}, ¡gracias por comprar en {{2}}! Esperamos que disfrutes tu compra. Cuéntanos si podemos mejorar algo.",
      fr: "Bonjour {{1}}, merci d'avoir fait vos achats chez {{2}} ! Nous espérons que votre achat vous plaira. Dites-nous si nous pouvons nous améliorer.",
    },
  },
  {
    id: "national_day",
    title: "National Day offer",
    tags: ["seasonal", "offers"],
    description: "Celebrate a national day or public holiday with a thank-you offer.",
    samples: ["Sara", "National Day", "15%", "our stores"],
    body: {
      en: "Hi {{1}}, happy {{2}}! Celebrate with {{3}} off at {{4}} this week. Thank you for being part of our community.",
      ar: "مرحباً {{1}}، كل عام وأنتم بخير بمناسبة {{2}}! احتفل معنا بخصم {{3}} في {{4}} هذا الأسبوع. شكراً لكونك جزءاً من مجتمعنا.",
      es: "Hola {{1}}, ¡feliz {{2}}! Celebra con {{3}} de descuento en {{4}} esta semana. Gracias por ser parte de nuestra comunidad.",
      fr: "Bonjour {{1}}, joyeux {{2}} ! Profitez de {{3}} de réduction chez {{4}} cette semaine. Merci de faire partie de notre communauté.",
    },
  },
  {
    id: "free_delivery",
    title: "Free delivery offer",
    tags: ["offers"],
    description: "Encourage orders with free delivery above a set amount.",
    samples: ["Sara", "200", "Sunday"],
    body: {
      en: "Hi {{1}}, enjoy free delivery on all orders over {{2}} until {{3}}. Order today and we'll bring it to your door.",
      ar: "مرحباً {{1}}، استمتع بالتوصيل المجاني لجميع الطلبات التي تزيد عن {{2}} حتى {{3}}. اطلب اليوم وسنوصله إلى باب منزلك.",
      es: "Hola {{1}}, disfruta de envío gratis en pedidos superiores a {{2}} hasta el {{3}}. Pide hoy y te lo llevamos a la puerta de tu casa.",
      fr: "Bonjour {{1}}, profitez de la livraison gratuite pour toute commande de plus de {{2}} jusqu'au {{3}}. Commandez aujourd'hui, nous vous livrons à domicile.",
    },
  },
  {
    id: "next_visit_reminder",
    title: "Time for your next visit",
    tags: ["reminders", "winback"],
    description: "Nudge customers to book again after a while.",
    samples: ["Sara", "our team"],
    body: {
      en: "Hi {{1}}, it's been a while since your last visit. Book your next appointment with {{2}} and we'll take care of the rest.",
      ar: "مرحباً {{1}}، مضى وقت منذ زيارتك الأخيرة. احجز موعدك القادم مع {{2}} وسنتولى الباقي.",
      es: "Hola {{1}}, ha pasado un tiempo desde tu última visita. Reserva tu próxima cita con {{2}} y nosotros nos encargamos del resto.",
      fr: "Bonjour {{1}}, cela fait un moment depuis votre dernière visite. Réservez votre prochain rendez-vous avec {{2}} et nous nous occupons du reste.",
    },
  },
  {
    id: "bookings_open",
    title: "Bookings now open",
    tags: ["launches", "events"],
    description: "Announce that bookings for a season, class or event are open.",
    samples: ["Sara", "Ramadan", "1 March"],
    body: {
      en: "Hi {{1}}, bookings for {{2}} are now open! Reserve your spot before {{3}} to avoid disappointment.",
      ar: "مرحباً {{1}}، فتح باب الحجز لـ {{2}}! احجز مكانك قبل {{3}} حتى لا تفوتك الفرصة.",
      es: "Hola {{1}}, ¡ya están abiertas las reservas para {{2}}! Reserva tu lugar antes del {{3}} para no quedarte sin él.",
      fr: "Bonjour {{1}}, les réservations pour {{2}} sont ouvertes ! Réservez votre place avant le {{3}} pour ne pas être déçu.",
    },
  },
  {
    id: "membership_renewal",
    title: "Membership renewal",
    tags: ["reminders", "loyalty"],
    description: "Remind members to renew, with a small discount.",
    samples: ["Sara", "15 December", "10%"],
    body: {
      en: "Hi {{1}}, your membership ends on {{2}}. Renew before then and enjoy {{3}} off your next term.",
      ar: "مرحباً {{1}}، تنتهي عضويتك في {{2}}. جدد قبل ذلك واستمتع بخصم {{3}} على الفترة القادمة.",
      es: "Hola {{1}}, tu membresía termina el {{2}}. Renueva antes y disfruta de {{3}} de descuento en tu próximo periodo.",
      fr: "Bonjour {{1}}, votre abonnement se termine le {{2}}. Renouvelez avant cette date et profitez de {{3}} de réduction sur votre prochaine période.",
    },
  },
];

/** "Reply STOP to unsubscribe" in each starter language (the word STOP is always understood). */
export const STARTER_FOOTER: Copy = {
  en: "Reply STOP to unsubscribe",
  ar: "للإلغاء أرسل: توقف",
  es: "Responde STOP para darte de baja",
  fr: "Répondez STOP pour vous désabonner",
  pt_BR: "Responda STOP para cancelar",
  de: "Antworten Sie STOP zum Abmelden",
  tr: "Çıkmak için STOP yazın",
  id: "Balas STOP untuk berhenti",
  hi: "बंद करने के लिए STOP लिखें",
  ur: "بند کرنے کے لیے STOP لکھیں",
};

export function isStarterLanguage(code: string): code is keyof Copy {
  return STARTER_LANGUAGES.some((l) => l.code === code);
}

/** The languages a starter is written in (English first). */
export function starterLanguages(s: Starter): (typeof STARTER_LANGUAGES)[number][] {
  return STARTER_LANGUAGES.filter((l) => !!s.body[l.code]);
}

/** A pre-filled wizard form for a starter, or null when the id / language is unknown. */
export function starterForm(id: string, lang: string): WaTemplateForm | null {
  const starter = STARTERS.find((s) => s.id === id);
  if (!starter || !isStarterLanguage(lang) || !starter.body[lang]) return null;
  const base: WaTemplateForm = {
    type: "custom",
    lto: { text: "", hasExpiration: true },
    auth: { buttonText: "Copy code", expiryMinutes: 10, securityNote: true },
    flow: { flowId: "", buttonText: "Open form", screen: "" },
    carousel: { cards: [] },
    payment: { method: "pix_dynamic_code", sample: "" },
    name: `${starter.id}_${lang.toLowerCase()}`,
    category: "MARKETING",
    language: lang,
    header: { type: "none", text: "", textSample: "", mediaHandle: "", mediaFileName: "", mediaPreview: "" },
    body: starter.body[lang]!,
    bodySamples: [...starter.samples],
    footer: STARTER_FOOTER[lang],
    buttons: [],
  };
  if (starter.carousel) {
    // Carousel templates are body + cards (no footer). The pictures or videos are added in the builder.
    const media: "image" | "video" = starter.carousel.media ?? "image";
    return {
      ...base,
      type: "carousel",
      footer: "",
      carousel: {
        cards: starter.carousel.cards.map((c) => ({
          headerType: media,
          mediaHandle: "",
          mediaFileName: "",
          mediaPreview: "",
          body: "",
          bodySamples: [],
          buttons: [{ type: "url" as const, text: c.button[lang] ?? c.button.en, url: c.url }],
        })),
      },
    };
  }
  if (starter.lto) {
    // Offer templates have no footer; the end time is chosen per campaign.
    return {
      ...base,
      type: "lto",
      lto: { text: starter.lto[lang] ?? starter.lto.en, hasExpiration: true },
      footer: "",
      buttons: [{ type: "copy_code", text: "", code: starter.code ?? "SAVE20" }],
    };
  }
  return base;
}
