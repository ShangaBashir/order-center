import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { Language, Direction } from '../types';
import { linkRequestTranslations } from './linkRequestTranslations';
import { accountTrackingStrings } from './accountTrackingStrings';
import { customerStrings } from './customerStrings';
import { landingStrings } from './landingStrings';

interface LanguageContextType {
  language: Language;
  direction: Direction;
  setLanguage: (lang: Language) => void;
  t: (key: string) => string;
}

const translations: Record<Language, Record<string, string>> = {
  en: {
    // Nav
    'nav.home': 'Home',
    'nav.about': 'About',
    'nav.services': 'Services',
    'nav.offers': 'Offers',
    'nav.products': 'Products',
    'nav.contact': 'Contact',

    // Hero
    'hero.headline': 'Shop From Global Websites.',
    'hero.headline2': 'We Bring It To You.',
    'hero.desc': 'Find what you want from international websites and let us handle the purchasing, shipping, and delivery.',
    'hero.cta1': 'Start Shopping',
    'hero.cta2': 'Track Your Order',

    // How it works
    'hiw.title': 'How It Works',
    'hiw.subtitle': 'Simple steps to get your international products delivered right to your door.',
    'hiw.step1': 'Find Your Product',
    'hiw.step1.desc': 'Browse any international website and find the product you want.',
    'hiw.step2': 'Send Us the Link',
    'hiw.step2.desc': 'Share the product link with us via WhatsApp or our contact form.',
    'hiw.step3': 'Get Your Quote',
    'hiw.step3.desc': 'We calculate the total cost including product price and shipping.',
    'hiw.step4': 'Confirm Your Order',
    'hiw.step4.desc': 'Approve the quote and make your payment securely.',
    'hiw.step5': 'We Purchase & Ship',
    'hiw.step5.desc': 'We buy the product on your behalf and ship it internationally.',
    'hiw.step6': 'Receive Your Package',
    'hiw.step6.desc': 'Your package is delivered to your door with full tracking.',

    // Partners
    'partners.title': 'Global Websites We Shop From',
    'partners.subtitle': 'We purchase from all major international platforms on your behalf.',

    // Why Choose Us
    'why.title': 'Why Choose Us',
    'why.subtitle': 'We make international shopping simple, safe, and reliable.',
    'why.1': 'Easy Ordering',
    'why.1.desc': 'Simple process — just send us the link and we handle everything.',
    'why.2': 'International Shopping',
    'why.2.desc': 'Access any global website, no matter where you are.',
    'why.3': 'Reliable Shipping',
    'why.3.desc': 'Fast and safe delivery of your packages worldwide.',
    'why.4': 'Order Tracking',
    'why.4.desc': 'Real-time updates on every stage of your shipment.',
    'why.5': 'Transparent Process',
    'why.5.desc': 'No hidden fees — full cost breakdown before you commit.',
    'why.6': 'Customer Support',
    'why.6.desc': '24/7 support to answer all your questions.',

    // CTA
    'cta.title': 'Ready to Shop Globally?',
    'cta.desc': 'Start your international shopping journey today. We handle everything — from purchase to delivery.',
    'cta.btn1': 'Get Started',
    'cta.btn2': 'Contact Us',

    // About
    'about.title': 'About Us',
    'about.who': 'Who We Are',
    'about.what': 'What We Do',
    'about.mission': 'Our Mission',
    'about.vision': 'Our Vision',
    'about.values': 'Our Values',
    'about.process': 'Our Process',

    // Services
    'services.title': 'Our Services',
    'services.subtitle': 'Comprehensive international shopping and shipping solutions.',
    'services.learn': 'Learn More',

    // Offers
    'offers.title': 'Special Offers',
    'offers.subtitle': 'Exclusive deals and promotions for our valued customers.',
    'offers.valid': 'Valid until',
    'offers.cta': 'Claim Offer',

    // Contact
    'contact.title': 'Contact Us',
    'contact.subtitle': 'We\'re here to help with all your international shopping needs.',
    'contact.name': 'Full Name',
    'contact.email': 'Email Address',
    'contact.phone': 'Phone Number',
    'contact.subject': 'Subject',
    'contact.message': 'Message',
    'contact.send': 'Send Message',
    'contact.product': 'Have a product in mind?',
    'contact.product.desc': 'Send us the product link and we\'ll help you bring it to you.',
    'contact.hours': 'Business Hours',
    'contact.hours.desc': 'Mon–Sat: 9:00 AM – 8:00 PM',
    'contact.hotline': 'Direct Customer Care',
    'contact.phoneCall': 'Call or Email Our Team',

    // Tracking
    'tracking.title': 'Track Your Order',
    'tracking.placeholder': 'Enter Order ID, Tracking Number, or Invoice ID',
    'tracking.btn': 'Track Order',
    'tracking.order': 'Order Number',
    'tracking.status': 'Current Status',
    'tracking.product': 'Product',
    'tracking.origin': 'Origin',
    'tracking.destination': 'Destination',
    'tracking.estimated': 'Estimated Delivery',
    'tracking.updated': 'Last Updated',

    // Order progress stepper
    'progress.step': 'Step {n} of {total}',
    'progress.s1': 'Purchased',
    'progress.s2': 'Received in Warehouse',
    'progress.s3': 'Dispatched from Warehouse',
    'progress.s4': 'Arrived',
    'progress.s5': 'Done',
    'progress.s1.short': 'Purchased',
    'progress.s2.short': 'Warehouse',
    'progress.s3.short': 'Dispatched',
    'progress.s4.short': 'Arrived',
    'progress.s5.short': 'Done',
    'progress.canceled': 'Order canceled',
    'progress.canceled.desc': 'This order was canceled and will not continue.',
    'progress.completed': 'Delivered, order complete',
    'progress.pending': 'Pending',
    'progress.eta': 'Estimated delivery',
    'progress.ariaLabel': 'Order progress',
    'tracking.s1': 'Purchased',
    'tracking.s2': 'In Office',
    'tracking.s3': 'Arrived',

    // Search
    'search.placeholder': 'Search services, offers, and more...',
    'search.suggestions': 'Quick Searches',
    'search.noresult': 'No results found',

    // Footer
    'footer.company': 'Company',
    'footer.customer': 'Customer',
    'footer.contact': 'Contact',
    'footer.rights': 'All rights reserved.',
    'footer.track': 'Track Order',
    'footer.how': 'How It Works',
    'footer.faq': 'FAQ',
    'footer.support': 'Support',
    'footer.desc': 'Your trusted partner for international shopping and shipping. We bring the world\'s best products to your doorstep.',

    // Language
    // Order access and "Add order by Order ID"
    "access.title": "Unable to View Order",
    "access.SIGN_IN_REQUIRED": "Please sign in to track your order. Order tracking is only available to registered customers.",
    "access.NOT_CUSTOMER": "Your account is not connected to a Customer ID yet. Open My Account and connect the Customer ID you received from Order Center to view your orders.",
    "access.ORDER_NOT_LINKED": "We could not find this order in your account. If it is your order, open My Account and add it with \"Add order by Order ID\" (it must be an order placed with this account's phone number or email), or contact Order Center to attach it to your Customer ID.",
    "access.INVOICE_NO_SHIPMENTS": "This invoice does not have any linked shipments to track yet.",
    "access.CLAIM_NOT_FOUND": "No order with this ID was found for your account. Please check the Order ID, and make sure your account uses the same phone number or email address as the order.",
    "access.CLAIM_EMPTY": "Please enter your Order ID.",
    "access.openAccount": "Open My Account",
    "claim.title": "Add order by Order ID",
    "claim.hint": "Have an order that is not listed? Enter its Order ID. It must be an order placed with this account's phone number or email.",
    "claim.placeholder": "Order ID, e.g. ORD-9X7K2M4P",
    "claim.button": "Add order",
    "claim.added": "Order added to your account.",
    "claim.already": "This order is already in your account.",

    'lang.en': 'English',
    'lang.ku': 'Kurdish',
    'lang.ar': 'Arabic',
  },

  ku: {
    'nav.home': 'سەرەکی',
    'nav.about': 'دەربارەی ئێمە',
    'nav.services': 'خزمەتگوزاریەکان',
    'nav.offers': 'پێشکەشکراوەکان',
    'nav.products': 'بەرهەمەکان',
    'nav.contact': 'پەیوەندی',

    'hero.headline': 'کاڵا بکڕە لە وێبسایتە جیهانییەکان.',
    'hero.headline2': 'ئێمە دەیهێنینەوە بۆت.',
    'hero.desc': 'ئەوەی دەتەوێت بدۆزەوە لە وێبسایتە نێودەوڵەتییەکان و بێڵە ئێمە کڕین، بارکردن، و گەیاندنەکەی بکەین.',
    'hero.cta1': 'دەست پێبکە بە کڕین',
    'hero.cta2': 'ئامێرۆزی داواکارییەکەت',

    'hiw.title': 'چۆن کار دەکات',
    'hiw.subtitle': 'هەنگاوە سادەکان بۆ گەیاندنی کاڵاکانی نێودەوڵەتی بۆ دەرگاکەت.',
    'hiw.step1': 'کاڵاکەت بدۆزەوە',
    'hiw.step1.desc': 'لە هەر وێبسایتێکی نێودەوڵەتی بگەڕێ و کاڵاکەی دەتەوێت بدۆزەوە.',
    'hiw.step2': 'لینکەکە بنێرە بۆمان',
    'hiw.step2.desc': 'لینکی کاڵاکە لەڕێگەی واتساپ یان فۆرمی پەیوەندییەوە پێمان بنێرە.',
    'hiw.step3': 'نرخەکەت وەربگرە',
    'hiw.step3.desc': 'ئێمە کۆی تەواوی تێچوو لەوانە نرخی کاڵا و گەیاندن دادەنێین.',
    'hiw.step4': 'داواکاریەکەت پشتڕاست بکەوە',
    'hiw.step4.desc': 'نرخەکە بپەسەندە و پارەی بدە بە شێوەیەکی پارێزراو.',
    'hiw.step5': 'ئێمە دەکڕین و دەنێرین',
    'hiw.step5.desc': 'ئێمە کاڵاکە لە لایەنی تۆوە دەکڕین و نێودەوڵەتی دەیبەین.',
    'hiw.step6': 'گیفتەکەت وەربگرە',
    'hiw.step6.desc': 'گیفتەکەت بۆ دەرگاکەت دەگات لەگەڵ شوێنکەوتنی تەواو.',

    'partners.title': 'وێبسایتە جیهانییەکانی کڕینمان',
    'partners.subtitle': 'ئێمە لە هەموو پلاتفۆرمە نێودەوڵەتییە گەورەکان لە لایەنی تۆوە دەکڕین.',

    'why.title': 'بۆچی ئێمە هەڵبژێریت',
    'why.subtitle': 'کڕینی نێودەوڵەتی سادە، پارێزراو، و پشتیوانیکراو دەکەین.',
    'why.1': 'داواکاری ئاسان',
    'why.1.desc': 'پرۆسەیەکی سادە — تەنها لینکەکە بنێرە و ئێمە هەمووی دەکەین.',
    'why.2': 'کڕینی نێودەوڵەتی',
    'why.2.desc': 'هەر وێبسایتێکی جیهانی بگەیشتە پێی، لەو شوێنەی تۆی.',
    'why.3': 'گەیاندنی پشتیوانیکراو',
    'why.3.desc': 'گەیاندنی خێرا و پارێزراوی گیفتەکانت لە سەرانسەری جیهان.',
    'why.4': 'شوێنکەوتنی داواکاری',
    'why.4.desc': 'نوێکاریی کاتی ڕاستەقینە لەسەر هەموو قۆناغی بارکردنەکەت.',
    'why.5': 'پرۆسەیەکی ڕوون',
    'why.5.desc': 'چی تێچووی شاراوە نییە — خشتەی تەواوی تێچوو پێش پشتڕاستکردنەوە.',
    'why.6': 'پشتگیری کڕیار',
    'why.6.desc': 'پشتگیری ٢٤/٧ بۆ وەڵامدانەوەی هەموو پرسیارەکانت.',

    'cta.title': 'ئامادەیت کڕین لە جیهان؟',
    'cta.desc': 'ئەمڕۆ گەشتی کڕینی نێودەوڵەتیت دەست پێبکە. ئێمە هەمووی دەکەین — لە کڕینەوە تا گەیاندن.',
    'cta.btn1': 'دەستت پێبکە',
    'cta.btn2': 'پەیوەندیمان پێوە بکە',

    'about.title': 'دەربارەی ئێمە',
    'about.who': 'ئێمە کێین',
    'about.what': 'چی دەکەین',
    'about.mission': 'ئەرکی ئێمە',
    'about.vision': 'ئامانجی ئێمە',
    'about.values': 'بەهاکانی ئێمە',
    'about.process': 'پرۆسەکەمان',

    'services.title': 'خزمەتگوزاریەکانمان',
    'services.subtitle': 'چارەسەرە تەواوەکان بۆ کڕین و بارکردنی نێودەوڵەتی.',
    'services.learn': 'زیاتر بزانە',

    'offers.title': 'پێشکەشکراوە تایبەتەکان',
    'offers.subtitle': 'ئامرازە تایبەت و پرۆمۆشنەکان بۆ کڕیارە بەهاوەکانمان.',
    'offers.valid': 'دەرفەتی دوایی',
    'offers.cta': 'پێشکەشکراوەکە وەربگرە',

    'contact.title': 'پەیوەندیمان پێوە بکە',
    'contact.subtitle': 'ئێمە ئاماده ین بۆ یاریدانت لە هەموو پرسیارەکانی کڕینی نێودەوڵەتی.',
    'contact.name': 'ناوی تەواو',
    'contact.email': 'ئیمەیل',
    'contact.phone': 'ژمارەی تەلەفۆن',
    'contact.subject': 'بابەت',
    'contact.message': 'پەیام',
    'contact.send': 'پەیامەکە بنێرە',
    'contact.product': 'کاڵایەکت لە بیرەوە؟',
    'contact.product.desc': 'لینکی کاڵاکە بنێرە و ئێمە یاریدەدەین بیهێنیتەوە.',
    'contact.hours': 'کاتی کاری',
    'contact.hours.desc': 'دووشەممە-شەممە: ٩:٠٠ بەیانی – ٨:٠٠ ئێوارە',
    'contact.hotline': 'خزمەتگوزاری ڕاستەوخۆ',
    'contact.phoneCall': 'پەیوەندی تەلەفۆنی و ئیمەیڵ',

    'tracking.title': 'داواکاریەکەت شوێن بکەوە',
    'tracking.placeholder': 'ژمارەی داواکاری، شوێنکەوتن یان ژمارەی پسوولە بنووسە',
    'tracking.btn': 'شوێن بکەوە',
    'tracking.order': 'ژمارەی داواکاری',
    'tracking.status': 'دۆخی ئێستا',
    'tracking.product': 'کاڵا',
    'tracking.origin': 'ئەندازەی دەرکەوتن',
    'tracking.destination': 'مەوداگەی گەیشتن',
    'tracking.estimated': 'ئەندازەی گەیاندن',
    'tracking.updated': 'کاتی دوایین نوێکاری',

    // Order progress stepper
    'progress.step': 'هەنگاوی {n} لە {total}',
    'progress.s1': 'کڕدرا',
    'progress.s2': 'گەیشتە کۆگا',
    'progress.s3': 'لە کۆگاوە نێردرا',
    'progress.s4': 'گەیشت',
    'progress.s5': 'تەواو بوو',
    'progress.s1.short': 'کڕدرا',
    'progress.s2.short': 'کۆگا',
    'progress.s3.short': 'نێردرا',
    'progress.s4.short': 'گەیشت',
    'progress.s5.short': 'تەواو',
    'progress.canceled': 'داواکاری هەڵوەشێنرایەوە',
    'progress.canceled.desc': 'ئەم داواکارییە هەڵوەشێنرایەوە و بەردەوام نابێت.',
    'progress.completed': 'گەیەندرا، داواکاری تەواو بوو',
    'progress.pending': 'چاوەڕوان',
    'progress.eta': 'کاتی گەیاندنی خەمڵێنراو',
    'progress.ariaLabel': 'قۆناغەکانی داواکاری',
    'tracking.s1': 'کڕدرا',
    'tracking.s2': 'لە ئۆفیسە',
    'tracking.s3': 'گەیشت',

    'search.placeholder': 'بگەڕێ لە خزمەتگوزاری، پێشکەشکراوە, و زیاتر...',
    'search.suggestions': 'گەڕانی خێرا',
    'search.noresult': 'ئەنجامێک نەدۆزرایەوە',

    'footer.company': 'کۆمپانیا',
    'footer.customer': 'کڕیار',
    'footer.contact': 'پەیوەندی',
    'footer.rights': 'هەموو مافەکان پارێزراون.',
    'footer.track': 'شوێن بکەوتنی داواکاری',
    'footer.how': 'چۆن کار دەکات',
    'footer.faq': 'پرسیاری بەربڵاو',
    'footer.support': 'پشتگیری',
    'footer.desc': 'هاوبەشی متمانەپێکراوت بۆ کڕین و بارکردنی نێودەوڵەتی. باشترین کاڵاکانی جیهان دەهێنینە دەرگاکەت.',

    // Order access and "Add order by Order ID"
    "access.title": "ناتوانرێت داواکارییەکە ببینرێت",
    "access.SIGN_IN_REQUIRED": "تکایە بچۆ ژوورەوە بۆ بەدواداچوونی داواکارییەکەت. بەدواداچوونی داواکاری تەنها بۆ کڕیارە تۆمارکراوەکانە.",
    "access.NOT_CUSTOMER": "هەژمارەکەت هێشتا بە ناسنامەی کڕیار (Customer ID) نەبەستراوەتەوە. بچۆ بۆ «هەژماری من» و ئەو ناسنامەی کڕیارەی لە ئۆردەر سەنتەرەوە وەرتگرتووە بیبەستەوە بۆ بینینی داواکارییەکانت.",
    "access.ORDER_NOT_LINKED": "ئەم داواکارییە لە هەژمارەکەتدا نەدۆزرایەوە. ئەگەر داواکاریی خۆتە، بچۆ بۆ «هەژماری من» و بە «زیادکردنی داواکاری بە ژمارەی داواکاری» زیادی بکە (دەبێت بە هەمان ژمارەی مۆبایل یان ئیمەیڵی ئەم هەژمارە تۆمارکرابێت)، یان پەیوەندی بە ئۆردەر سەنتەرەوە بکە بۆ ئەوەی بیبەستێتەوە بە ناسنامەی کڕیارەکەتەوە.",
    "access.INVOICE_NO_SHIPMENTS": "ئەم پسوولەیە هێشتا هیچ بارێکی پەیوەندیداری تێدا نییە بۆ بەدواداچوون.",
    "access.CLAIM_NOT_FOUND": "هیچ داواکارییەک بەم ژمارەیە بۆ هەژمارەکەت نەدۆزرایەوە. تکایە ژمارەی داواکارییەکە بپشکنە و دڵنیابە کە هەژمارەکەت هەمان ژمارەی مۆبایل یان ئیمەیڵی داواکارییەکەی هەیە.",
    "access.CLAIM_EMPTY": "تکایە ژمارەی داواکارییەکەت بنووسە.",
    "access.openAccount": "کردنەوەی هەژماری من",
    "claim.title": "زیادکردنی داواکاری بە ژمارەی داواکاری",
    "claim.hint": "داواکارییەکت هەیە کە لێرە نییە؟ ژمارەی داواکارییەکەی بنووسە. دەبێت بە هەمان ژمارەی مۆبایل یان ئیمەیڵی ئەم هەژمارە تۆمارکرابێت.",
    "claim.placeholder": "ژمارەی داواکاری، بۆ نموونە ORD-9X7K2M4P",
    "claim.button": "زیادکردن",
    "claim.added": "داواکارییەکە زیادکرا بۆ هەژمارەکەت.",
    "claim.already": "ئەم داواکارییە پێشتر لە هەژمارەکەتدایە.",

    'lang.en': 'English',
    'lang.ku': 'کوردی',
    'lang.ar': 'عربی',
  },

  ar: {
    'nav.home': 'الرئيسية',
    'nav.about': 'من نحن',
    'nav.services': 'خدماتنا',
    'nav.offers': 'العروض',
    'nav.products': 'المنتجات',
    'nav.contact': 'تواصل معنا',

    'hero.headline': 'تسوّق من المواقع العالمية.',
    'hero.headline2': 'نوصلها إليك.',
    'hero.desc': 'اعثر على ما تريد من المواقع الدولية ودعنا نتولى الشراء والشحن والتوصيل.',
    'hero.cta1': 'ابدأ التسوق',
    'hero.cta2': 'تتبع طلبك',

    'hiw.title': 'كيف يعمل',
    'hiw.subtitle': 'خطوات بسيطة لإيصال منتجاتك الدولية إلى بابك.',
    'hiw.step1': 'اعثر على منتجك',
    'hiw.step1.desc': 'تصفح أي موقع دولي وابحث عن المنتج الذي تريده.',
    'hiw.step2': 'أرسل لنا الرابط',
    'hiw.step2.desc': 'شاركنا رابط المنتج عبر واتساب أو نموذج التواصل.',
    'hiw.step3': 'احصل على عرض السعر',
    'hiw.step3.desc': 'نحسب التكلفة الإجمالية شاملة سعر المنتج والشحن.',
    'hiw.step4': 'أكد طلبك',
    'hiw.step4.desc': 'وافق على السعر وادفع بأمان.',
    'hiw.step5': 'نشتري ونشحن',
    'hiw.step5.desc': 'نشتري المنتج بالنيابة عنك ونشحنه دولياً.',
    'hiw.step6': 'استلم طردك',
    'hiw.step6.desc': 'يُسلَّم طردك إلى بابك مع تتبع كامل.',

    'partners.title': 'المواقع العالمية التي نتسوق منها',
    'partners.subtitle': 'نشتري من جميع المنصات الدولية الكبرى بالنيابة عنك.',

    'why.title': 'لماذا نحن',
    'why.subtitle': 'نجعل التسوق الدولي سهلاً وآمناً وموثوقاً.',
    'why.1': 'طلب سهل',
    'why.1.desc': 'عملية بسيطة — فقط أرسل الرابط ونحن نتولى كل شيء.',
    'why.2': 'تسوق دولي',
    'why.2.desc': 'الوصول إلى أي موقع عالمي، أينما كنت.',
    'why.3': 'شحن موثوق',
    'why.3.desc': 'توصيل سريع وآمن لطرودك في جميع أنحاء العالم.',
    'why.4': 'تتبع الطلبات',
    'why.4.desc': 'تحديثات فورية على كل مرحلة من مراحل شحنتك.',
    'why.5': 'عملية شفافة',
    'why.5.desc': 'لا رسوم خفية — تفصيل كامل للتكلفة قبل التأكيد.',
    'why.6': 'دعم العملاء',
    'why.6.desc': 'دعم على مدار الساعة للإجابة على جميع أسئلتك.',

    'cta.title': 'مستعد للتسوق عالمياً؟',
    'cta.desc': 'ابدأ رحلة التسوق الدولي اليوم. نتولى كل شيء — من الشراء حتى التوصيل.',
    'cta.btn1': 'ابدأ الآن',
    'cta.btn2': 'تواصل معنا',

    'about.title': 'من نحن',
    'about.who': 'من نحن',
    'about.what': 'ماذا نفعل',
    'about.mission': 'مهمتنا',
    'about.vision': 'رؤيتنا',
    'about.values': 'قيمنا',
    'about.process': 'عمليتنا',

    'services.title': 'خدماتنا',
    'services.subtitle': 'حلول شاملة للتسوق والشحن الدولي.',
    'services.learn': 'اعرف أكثر',

    'offers.title': 'عروض خاصة',
    'offers.subtitle': 'صفقات وعروض ترويجية حصرية لعملائنا الكرام.',
    'offers.valid': 'صالح حتى',
    'offers.cta': 'احصل على العرض',

    'contact.title': 'تواصل معنا',
    'contact.subtitle': 'نحن هنا للمساعدة في جميع احتياجات التسوق الدولي.',
    'contact.name': 'الاسم الكامل',
    'contact.email': 'البريد الإلكتروني',
    'contact.phone': 'رقم الهاتف',
    'contact.subject': 'الموضوع',
    'contact.message': 'الرسالة',
    'contact.send': 'إرسال الرسالة',
    'contact.product': 'لديك منتج في ذهنك؟',
    'contact.product.desc': 'أرسل لنا رابط المنتج وسنساعدك على إحضاره.',
    'contact.hours': 'ساعات العمل',
    'contact.hours.desc': 'الاثنين – السبت: 9:00 ص – 8:00 م',
    'contact.hotline': 'خدمة العملاء المباشرة',
    'contact.phoneCall': 'الاتصال الهاتفي والبريد الإلكتروني',

    'tracking.title': 'تتبع طلبك',
    'tracking.placeholder': 'أدخل رقم الطلب أو رقم التتبع أو رقم الفاتورة',
    'tracking.btn': 'تتبع الطلب',
    'tracking.order': 'رقم الطلب',
    'tracking.status': 'الحالة الحالية',
    'tracking.product': 'المنتج',
    'tracking.origin': 'المصدر',
    'tracking.destination': 'الوجهة',
    'tracking.estimated': 'التسليم المتوقع',
    'tracking.updated': 'آخر تحديث',

    // Order progress stepper
    'progress.step': 'الخطوة {n} من {total}',
    'progress.s1': 'تم الشراء',
    'progress.s2': 'استلم في المستودع',
    'progress.s3': 'شُحن من المستودع',
    'progress.s4': 'وصل',
    'progress.s5': 'مكتمل',
    'progress.s1.short': 'الشراء',
    'progress.s2.short': 'المستودع',
    'progress.s3.short': 'الشحن',
    'progress.s4.short': 'وصل',
    'progress.s5.short': 'مكتمل',
    'progress.canceled': 'تم إلغاء الطلب',
    'progress.canceled.desc': 'تم إلغاء هذا الطلب ولن يستمر.',
    'progress.completed': 'تم التسليم، الطلب مكتمل',
    'progress.pending': 'قيد الانتظار',
    'progress.eta': 'موعد التسليم المتوقع',
    'progress.ariaLabel': 'تقدم الطلب',
    'tracking.s1': 'تم الشراء',
    'tracking.s2': 'في المكتب',
    'tracking.s3': 'وصل',

    'search.placeholder': 'ابحث عن الخدمات والعروض والمزيد...',
    'search.suggestions': 'بحث سريع',
    'search.noresult': 'لا توجد نتائج',

    'footer.company': 'الشركة',
    'footer.customer': 'العميل',
    'footer.contact': 'تواصل',
    'footer.rights': 'جميع الحقوق محفوظة.',
    'footer.track': 'تتبع الطلب',
    'footer.how': 'كيف يعمل',
    'footer.faq': 'الأسئلة الشائعة',
    'footer.support': 'الدعم',
    'footer.desc': 'شريكك الموثوق للتسوق والشحن الدولي. نجلب أفضل منتجات العالم إلى بابك.',

    // Order access and "Add order by Order ID"
    "access.title": "تعذر عرض الطلب",
    "access.SIGN_IN_REQUIRED": "يرجى تسجيل الدخول لتتبع طلبك. تتبع الطلبات متاح للعملاء المسجلين فقط.",
    "access.NOT_CUSTOMER": "حسابك غير مرتبط برقم عميل (Customer ID) بعد. افتح «حسابي» واربط رقم العميل الذي حصلت عليه من Order Center لعرض طلباتك.",
    "access.ORDER_NOT_LINKED": "لم نتمكن من العثور على هذا الطلب في حسابك. إذا كان طلبك، افتح «حسابي» وأضفه عبر «إضافة طلب برقم الطلب» (يجب أن يكون الطلب مسجلاً برقم الهاتف أو البريد الإلكتروني نفسه لهذا الحساب)، أو تواصل مع Order Center لربطه برقم العميل الخاص بك.",
    "access.INVOICE_NO_SHIPMENTS": "لا تحتوي هذه الفاتورة على أي شحنات مرتبطة للتتبع حتى الآن.",
    "access.CLAIM_NOT_FOUND": "لم يتم العثور على طلب بهذا الرقم لحسابك. يرجى التحقق من رقم الطلب، والتأكد من أن حسابك يستخدم رقم الهاتف أو البريد الإلكتروني نفسه المسجل في الطلب.",
    "access.CLAIM_EMPTY": "يرجى إدخال رقم الطلب.",
    "access.openAccount": "فتح حسابي",
    "claim.title": "إضافة طلب برقم الطلب",
    "claim.hint": "لديك طلب غير موجود في القائمة؟ أدخل رقم الطلب. يجب أن يكون مسجلاً برقم الهاتف أو البريد الإلكتروني نفسه لهذا الحساب.",
    "claim.placeholder": "رقم الطلب، مثال ORD-9X7K2M4P",
    "claim.button": "إضافة الطلب",
    "claim.added": "تمت إضافة الطلب إلى حسابك.",
    "claim.already": "هذا الطلب موجود بالفعل في حسابك.",

    'lang.en': 'English',
    'lang.ku': 'Kurdish',
    'lang.ar': 'العربية',
  },
};

// Customer ID link request texts (kept in their own file)
(Object.keys(linkRequestTranslations) as Language[]).forEach(lang => {
  if (translations[lang]) Object.assign(translations[lang], linkRequestTranslations[lang as 'en' | 'ku' | 'ar']);
});

(['en', 'ku', 'ar'] as Language[]).forEach(lang => Object.assign(translations[lang], landingStrings[lang])); // new landing page texts
// My Account / tracking / dates / history-note texts (kept in their own file)
(Object.keys(accountTrackingStrings) as Language[]).forEach(lang => {
  if (translations[lang]) Object.assign(translations[lang], accountTrackingStrings[lang as 'en' | 'ku' | 'ar']);
});

const LanguageContext = createContext<LanguageContextType | undefined>(undefined);

export const LanguageProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  // Read the saved language before the first render, so text stored during that render
  // (e.g. a tracking error) is never made in English for a Kurdish or Arabic visitor.
  const [language, setLanguageState] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem('language') as Language | null;
      if (saved && ['en', 'ku', 'ar'].includes(saved)) return saved;
    } catch { /* storage blocked */ }
    return 'en';
  });

  const direction: Direction = language === 'en' ? 'ltr' : 'rtl';

  useEffect(() => {
    document.documentElement.dir = direction;
    document.documentElement.lang = language;
  }, [language, direction]);

  const setLanguage = (lang: Language) => {
    setLanguageState(lang);
    localStorage.setItem('language', lang);
  };

  useEffect(() => {
    const saved = localStorage.getItem('language') as Language | null;
    if (saved && ['en', 'ku', 'ar'].includes(saved)) {
      setLanguageState(saved);
    }
  }, []);

  const t = (key: string): string => {
    return translations[language][key] || customerStrings[language]?.[key] ||
      translations['en'][key] || customerStrings.en[key] || key;
  };

  return (
    <LanguageContext.Provider value={{ language, direction, setLanguage, t }}>
      {children}
    </LanguageContext.Provider>
  );
};

export const useLanguage = (): LanguageContextType => {
  const ctx = useContext(LanguageContext);
  if (!ctx) throw new Error('useLanguage must be used within LanguageProvider');
  return ctx;
};
