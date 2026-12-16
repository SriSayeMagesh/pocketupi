export type Lang = 'en' | 'hi';

export const COPY = {
  en: {
    appTagline: 'Connectivity-Independent Digital Payments',
    aboutTitle: 'About This Prototype',
    aboutBody:
      'Solves UPI failure in zero-internet rural/transit zones using RBI Escrow-backed Offline Pocket cash, *99# USSD, and live Open-API bank verification.',
    payAnyone: 'Pay anyone on UPI',
    pocketBalance: 'Pocket Balance (UPI Lite / Offline)',
    addToPocket: 'Add to Pocket',
    people: 'People',
    businesses: 'Businesses & Recharge',
    passbookTitle: 'Show transaction history (Passbook)',
    checkBalTitle: 'Check bank balance',
    offlineTitle: 'OFFLINE POCKET ONLY',
    availablePocket: 'Available Pocket Amount',
    payViaUpiOffline: 'Pay via UPI ID (Offline)',
    payOfflineBtn: 'Pay Offline Now',
    howWorksHeading: 'How RBI-Approved Offline UPI Really Works',
  },
  hi: {
    appTagline: 'बिना इंटरनेट के सुरक्षित डिजिटल भुगतान',
    aboutTitle: 'प्रोजेक्ट परिचय (About)',
    aboutBody:
      'ग्रामीण व बिना-नेटवर्क क्षेत्रों में UPI भुगतान के लिए RBI एस्क्रो ऑफलाइन पॉकेट, *99# USSD और लाइव बैंक IFSC सत्यापन।',
    payAnyone: 'किसी को भी UPI भुगतान करें',
    pocketBalance: 'पॉकेट बैलेंस (ऑफलाइन नकद)',
    addToPocket: 'पॉकेट में पैसे डालें',
    people: 'लोग (संपर्क)',
    businesses: 'दुकान और रिचार्ज',
    passbookTitle: 'लेन-देन पासबुक देखें',
    checkBalTitle: 'बैंक बैलेंस जांचें',
    offlineTitle: 'केवल ऑफलाइन पॉकेट',
    availablePocket: 'उपलब्ध पॉकेट राशि',
    payViaUpiOffline: 'UPI ID से ऑफलाइन भुगतान',
    payOfflineBtn: 'ऑफलाइन भुगतान करें',
    howWorksHeading: 'RBI-स्वीकृत ऑफलाइन UPI कैसे काम करता है',
  },
} as const;
