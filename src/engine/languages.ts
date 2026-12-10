export interface SuggestedElevenAgent {
  name: string;
  role: string;
  searchTag: string;
  gender: 'Male' | 'Female';
}

export interface LanguageOption {
  code: string;
  name: string;
  nativeName: string;
  region: 'Indian' | 'Global';
  elevenLabsCode: string;
  elevenLabsModel: 'eleven_v3' | 'eleven_multilingual_v2';
  searchKeywords: string[];
  previewSample: string;
  sampleScript: string;
  suggestedElevenAgents: SuggestedElevenAgent[];
}

export const LANGUAGES: LanguageOption[] = [
  {
    code: 'ml',
    name: 'Malayalam',
    nativeName: 'മലയാളം',
    region: 'Indian',
    elevenLabsCode: 'ml',
    elevenLabsModel: 'eleven_v3',
    searchKeywords: ['malayalam', 'kerala', 'malayali'],
    previewSample: 'നമസ്കാരം! ഈ കഥയുടെ പ്രധാന വിശദാംശങ്ങൾ നമുക്ക് കാണാം.',
    sampleScript:
      'കേരളത്തിലെ തുമ്പയിൽ നിന്നാണ് ഇന്ത്യയുടെ ആദ്യ റോക്കറ്റ് 1963-ൽ ആകാശത്തേക്ക് ഉയർന്നത്.\nസൈക്കിളിൽ റോക്കറ്റ് ഭാഗങ്ങൾ കൊണ്ടുപോയ ആ തുടക്കം ലോകത്തെ അത്ഭുതപ്പെടുത്തി.\nഡോ. വിക്രം സാരാഭായിയുടെയും എ.പി.ജെ. അബ്ദുൾ കലാമിന്റെയും സ്വപ്നം ഇന്ന് ചന്ദ്രനിലും ചൊവ്വയിലും എത്തിയിരിക്കുന്നു.',
    suggestedElevenAgents: [
      {
        name: 'Akhil - Malayalam',
        role: 'Natural Ernakulam/Kerala conversational narrator for reels & social stories',
        searchTag: 'Akhil Malayalam',
        gender: 'Male',
      },
      {
        name: 'Abhilash S',
        role: 'Upbeat, friendly Malayalam creator voice for explainers & YouTube',
        searchTag: 'Abhilash Malayalam',
        gender: 'Male',
      },
      {
        name: 'Pranav',
        role: 'Warm, crisp Malayalam documentary & storytelling voice',
        searchTag: 'Pranav Malayalam',
        gender: 'Male',
      },
      {
        name: 'Samitha',
        role: 'Soft, clear, expressive Malayalam female voice for editorial narration',
        searchTag: 'Samitha Malayalam',
        gender: 'Female',
      },
      {
        name: 'Manikandan',
        role: 'Calm, authoritative Malayalam voice for structured talking agents',
        searchTag: 'Manikandan Malayalam',
        gender: 'Male',
      },
    ],
  },
  {
    code: 'hi',
    name: 'Hindi',
    nativeName: 'हिन्दी',
    region: 'Indian',
    elevenLabsCode: 'hi',
    elevenLabsModel: 'eleven_multilingual_v2',
    searchKeywords: ['hindi', 'indian', 'hindustani'],
    previewSample: 'नमस्कार! आइए इस कहानी के सबसे रोचक पहलुओं को देखते हैं।',
    sampleScript:
      '15 अगस्त 1947 की आधी रात को एक नए राष्ट्र ने जन्म लिया।\nदशकों के संघर्ष और बलिदान के बाद, करोड़ों लोगों का सपना सच हुआ।\nसंविधान सभा में डॉ. भीमराव आंबेडकर ने दुनिया का सबसे बड़ा लिखित संविधान तैयार किया।\nआज भारत अंतरिक्ष से लेकर डिजिटल तकनीक तक विश्व मंच पर नेतृत्व कर रहा है।',
    suggestedElevenAgents: [
      {
        name: 'Hindi Documentary Narrator',
        role: 'Deep, authoritative Hindi documentary storyteller',
        searchTag: 'Hindi documentary',
        gender: 'Male',
      },
      {
        name: 'Hindi Conversational Host',
        role: 'Warm modern Hindi creator voice for reels & explainers',
        searchTag: 'Hindi conversational',
        gender: 'Female',
      },
    ],
  },
  {
    code: 'en-IN',
    name: 'Indian English',
    nativeName: 'English (India)',
    region: 'Indian',
    elevenLabsCode: 'en',
    elevenLabsModel: 'eleven_multilingual_v2',
    searchKeywords: ['indian', 'india'],
    previewSample: 'Hello! Let us explore the real story behind this breakthrough.',
    sampleScript:
      'On August 23, 2023, Chandrayaan-3 began its final descent toward the lunar south pole.\nBuilt on a budget of just 615 crore rupees, less than a Hollywood blockbuster.\nNo nation on Earth had ever landed softly in this shadowed crater region.\nAt 6:04 PM IST, Vikram touched down cleanly—and India made space history.',
    suggestedElevenAgents: [
      {
        name: 'Indian English Documentary',
        role: 'Articulate Indian-accented English broadcast narrator',
        searchTag: 'Indian English narration',
        gender: 'Male',
      },
      {
        name: 'Indian English Studio Host',
        role: 'Crisp modern Indian English explainer voice',
        searchTag: 'Indian accent',
        gender: 'Female',
      },
    ],
  },
  {
    code: 'ta',
    name: 'Tamil',
    nativeName: 'தமிழ்',
    region: 'Indian',
    elevenLabsCode: 'ta',
    elevenLabsModel: 'eleven_multilingual_v2',
    searchKeywords: ['tamil', 'chennai'],
    previewSample: 'வணக்கம்! இந்த வரலாற்றுக் கதையின் முக்கிய தருணங்களைக் காண்போம்.',
    sampleScript:
      'ஆயிரம் ஆண்டுகளுக்கு முன்பு தஞ்சாவூரில் பிரம்மாண்டமான பெருவுடையார் கோவில் கட்டப்பட்டது.\nஎண்பது டன் எடையுள்ள ஒற்றைக் கல் கோபுரத்தின் உச்சியில் எவ்வாறு ஏற்றப்பட்டது என்பது இன்றும் வியப்பாக உள்ளது.\nராஜராஜ சோழனின் கட்டிடக்கலை உலகப் பாரம்பரியமாகத் திகழ்கிறது.',
    suggestedElevenAgents: [
      {
        name: 'Tamil Storyteller',
        role: 'Native Tamil documentary & cultural narrator',
        searchTag: 'Tamil narration',
        gender: 'Male',
      },
      {
        name: 'Tamil Conversational Host',
        role: 'Expressive modern Tamil voice for short-form reels',
        searchTag: 'Tamil conversational',
        gender: 'Female',
      },
    ],
  },
  {
    code: 'te',
    name: 'Telugu',
    nativeName: 'తెలుగు',
    region: 'Indian',
    elevenLabsCode: 'te',
    elevenLabsModel: 'eleven_v3',
    searchKeywords: ['telugu', 'hyderabad'],
    previewSample: 'నమస్కారం! ఈ అద్భుతమైన కథను కలిసి తెలుసుకుందాం.',
    sampleScript:
      '2023లో చంద్రయాన్-3 చంద్రుని దక్షిణ ధ్రువంపై విజయవంతంగా అడుగుపెట్టింది.\nకేవలం 615 కోట్ల రూపాయల వ్యయంతో ఇస్రో శాస్త్రవేత్తలు ఈ అద్భుతాన్ని సాధించారు.\nభారత అంతరిక్ష చరిత్రలో ఇది సువర్ణాక్షరాలతో నిలిచిపోయింది.',
    suggestedElevenAgents: [
      {
        name: 'Telugu Narrative Voice',
        role: 'Clear native Telugu storytelling voice (Eleven v3)',
        searchTag: 'Telugu',
        gender: 'Male',
      },
    ],
  },
  {
    code: 'kn',
    name: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    region: 'Indian',
    elevenLabsCode: 'kn',
    elevenLabsModel: 'eleven_v3',
    searchKeywords: ['kannada', 'bengaluru'],
    previewSample: 'ನಮಸ್ಕಾರ! ಈ ಕುತೂಹಲಕಾರಿ ಕಥೆಯನ್ನು ಒಟ್ಟಿಗೆ ನೋಡೋಣ.',
    sampleScript:
      'ಬೆಂಗಳೂರಿನ ಇಸ್ರೋ ಕೇಂದ್ರದಿಂದ ಹೊರಟ ಮಂಗಳಯಾನ ಮೊದಲ ಪ್ರಯತ್ನದಲ್ಲೇ ಮಂಗಳ ಗ್ರಹವನ್ನು ತಲುಪಿತು.\nಜಗತ್ತಿನಲ್ಲೇ ಅತ್ಯಂತ ಕಡಿಮೆ ವೆಚ್ಚದಲ್ಲಿ ಈ ಸಾಧನೆ ಮಾಡಿದ ಮೊದಲ ದೇಶ ಭಾರತ.',
    suggestedElevenAgents: [
      {
        name: 'Kannada Documentary Voice',
        role: 'Warm native Kannada narrator (Eleven v3)',
        searchTag: 'Kannada',
        gender: 'Male',
      },
    ],
  },
  {
    code: 'bn',
    name: 'Bengali',
    nativeName: 'বাংলা',
    region: 'Indian',
    elevenLabsCode: 'bn',
    elevenLabsModel: 'eleven_v3',
    searchKeywords: ['bengali', 'bangla', 'kolkata'],
    previewSample: 'নমস্কার! চলুন এই অসাধারণ গল্পটি একসাথে জানি।',
    sampleScript:
      '১৯১৩ সালে রবীন্দ্রনাথ ঠাকুর গীতাঞ্জলি কাব্যগ্রন্থের জন্য সাহিত্যে নোবেল পুরস্কার লাভ করেন।\nতিনি ছিলেন এশিয়ার প্রথম নোবেল বিজয়ী কবি।\nতাঁর গান ও কবিতা আজও দুই দেশের জাতীয় সংগীত হিসেবে বিশ্বজুড়ে ধ্বনিত হয়।',
    suggestedElevenAgents: [
      {
        name: 'Bengali Editorial Narrator',
        role: 'Expressive Bengali documentary voice (Eleven v3)',
        searchTag: 'Bengali',
        gender: 'Male',
      },
    ],
  },
  {
    code: 'mr',
    name: 'Marathi',
    nativeName: 'मराठी',
    region: 'Indian',
    elevenLabsCode: 'mr',
    elevenLabsModel: 'eleven_v3',
    searchKeywords: ['marathi', 'maharashtra'],
    previewSample: 'नमस्कार! चला या प्रेरणादायी कथेचा प्रवास पाहूया.',
    sampleScript:
      'सतरावे शतक आणि सह्याद्रीच्या कडेकपारीतून स्वराज्याची मुहूर्तमेढ रोवली गेली.\nछत्रपती शिवाजी महाराजांनी अष्टप्रधान मंडळ आणि मजबूत आरमाराची उभारणी केली.\nत्यांचे धोरण आणि शौर्य आजही प्रेरणादायी आहे.',
    suggestedElevenAgents: [
      {
        name: 'Marathi Storyteller',
        role: 'Clear Marathi documentary narrator (Eleven v3)',
        searchTag: 'Marathi',
        gender: 'Male',
      },
    ],
  },
  {
    code: 'gu',
    name: 'Gujarati',
    nativeName: 'ગુજરાતી',
    region: 'Indian',
    elevenLabsCode: 'gu',
    elevenLabsModel: 'eleven_v3',
    searchKeywords: ['gujarati', 'gujarat'],
    previewSample: 'નમસ્તે! ચાલો આ ઐતિહાસિક વાર્તાને નજીકથી જોઈએ.',
    sampleScript:
      '૧૯૩૦ માં સાબરમતી આશ્રમથી દાંડી સુધીની ઐતિહાસિક કૂચ શરૂ થઈ.\n૨૪ દિવસ અને ૩૮૫ કિલોમીટરની આ યાત્રાએ સમગ્ર દેશને એક કર્યો.\nએક મુઠ્ઠી મીઠાથી આઝાદીની ચળવળને નવી દિશા મળી.',
    suggestedElevenAgents: [
      {
        name: 'Gujarati Narrator',
        role: 'Warm Gujarati storytelling voice (Eleven v3)',
        searchTag: 'Gujarati',
        gender: 'Male',
      },
    ],
  },
  {
    code: 'pa',
    name: 'Punjabi',
    nativeName: 'ਪੰਜਾਬੀ',
    region: 'Indian',
    elevenLabsCode: 'pa',
    elevenLabsModel: 'eleven_v3',
    searchKeywords: ['punjabi', 'punjab'],
    previewSample: 'ਸਤਿ ਸ੍ਰੀ ਅਕਾਲ! ਆਓ ਇਸ ਸ਼ਾਨਦਾਰ ਕਹਾਣੀ ਨੂੰ ਜਾਣੀਏ।',
    sampleScript:
      'ਪੰਜਾਬ ਦੀ ਧਰਤੀ ਨੇ ਹਰੀ ਕ੍ਰਾਂਤੀ ਰਾਹੀਂ ਭਾਰਤ ਨੂੰ ਅਨਾਜ ਵਿੱਚ ਆਤਮਨਿਰਭਰ ਬਣਾਇਆ।\nਕਿਸਾਨਾਂ ਦੀ ਮਿਹਨਤ ਅਤੇ ਵਿਗਿਆਨ ਦੇ ਮੇਲ ਨੇ ਇਤਿਹਾਸ ਰਚ ਦਿੱਤਾ।',
    suggestedElevenAgents: [
      {
        name: 'Punjabi Storyteller',
        role: 'Energetic native Punjabi voice (Eleven v3)',
        searchTag: 'Punjabi',
        gender: 'Male',
      },
    ],
  },
  {
    code: 'ur',
    name: 'Urdu',
    nativeName: 'اردو',
    region: 'Indian',
    elevenLabsCode: 'ur',
    elevenLabsModel: 'eleven_v3',
    searchKeywords: ['urdu'],
    previewSample: 'آداب! آئیے اس دلچسپ کہانی کے اہم پہلو دیکھتے ہیں۔',
    sampleScript:
      'تاج محل سترہویں صدی کی عظیم ترین تعمیرات میں سے ایک ہے۔\nبیس ہزار کاریگروں نے بائیس برس تک سنگِ مرمر پر لازوال فنکاری کی۔',
    suggestedElevenAgents: [
      {
        name: 'Urdu Documentary Narrator',
        role: 'Poetic, articulate Urdu narration voice (Eleven v3)',
        searchTag: 'Urdu',
        gender: 'Male',
      },
    ],
  },
  {
    code: 'en',
    name: 'English (Global)',
    nativeName: 'English',
    region: 'Global',
    elevenLabsCode: 'en',
    elevenLabsModel: 'eleven_multilingual_v2',
    searchKeywords: ['english'],
    previewSample: 'Welcome. Let us step inside the evidence wall for this story.',
    sampleScript:
      'In 1977, NASA launched two twin spacecraft toward the outer solar system.\nEach carried a 12-inch gold-plated copper record filled with Earth’s music and greetings in 55 languages.\nNearly fifty years later, Voyager 1 is more than 15 billion miles away, still whispering home.',
    suggestedElevenAgents: [
      {
        name: 'Documentary Broadcast Voice',
        role: 'Measured English documentary storyteller',
        searchTag: 'English documentary',
        gender: 'Male',
      },
    ],
  },
];

export function getLanguageByCode(code: string): LanguageOption {
  return LANGUAGES.find((l) => l.code === code) || LANGUAGES[0];
}
