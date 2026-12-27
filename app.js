(() => {
  'use strict';
  const DB_NAME='daily-english-db', DB_VERSION=3, ENRICHMENT_VERSION=9;
  const POS_LABELS={noun:'Noun',adjective:'Adjective',verb:'Verb',adverb:'Adverb',preposition:'Preposition',pronoun:'Pronoun',conjunction:'Conjunction',phrase:'Phrase',other:'Other'};
  const POS_ID={noun:'kata benda',adjective:'kata sifat',verb:'kata kerja',adverb:'kata keterangan',preposition:'kata depan',pronoun:'kata ganti',conjunction:'kata hubung',phrase:'frasa atau ungkapan',other:'jenis kata lainnya'};
  const LEVELS={easy:{label:'Beginner',num:'01'},intermediate:{label:'Intermediate',num:'02'},advanced:{label:'Advanced',num:'03'}};
  const state={db:null,config:null,bank:[],tatoebaPool:[],daily:[],vocabulary:[],sentences:[],quizzes:[],quizSession:null,selectedWord:null,selectedSentence:null,currentPage:'learn',apiBusy:false,rotationCycle:0,sentenceLoading:false,sentenceRequestPromise:null,profile:{name:'',avatar:''},streak:{current:0,longest:0,lastVisitDate:'',history:[]},streakCalendar:{year:0,month:0},theme:{mode:'light',accent:'emerald'}};
  const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
  const escapeHTML=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const norm=s=>String(s||'').toLocaleLowerCase('en').replace(/[’‘]/g,"'").replace(/[^a-z0-9']/g,'').replace(/'s$/,'');
  function localDate(){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:state.config?.timezone||'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const get=t=>parts.find(x=>x.type===t)?.value;return `${get('year')}-${get('month')}-${get('day')}`;}
  function localDateOf(value){if(!value)return '';if(/^\d{4}-\d{2}-\d{2}$/.test(String(value)))return String(value);const d=new Date(value);if(isNaN(d))return '';const parts=new Intl.DateTimeFormat('en-CA',{timeZone:state.config?.timezone||'Asia/Jakarta',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);const get=t=>parts.find(x=>x.type===t)?.value;return `${get('year')}-${get('month')}-${get('day')}`;}
  function yesterdayDate(dateStr=localDate()){const d=new Date(`${dateStr}T12:00:00Z`);if(isNaN(d))return '';d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10);}
  function formatDate(date){return new Intl.DateTimeFormat('en-US',{weekday:'long',year:'numeric',month:'long',day:'numeric',timeZone:state.config?.timezone||'Asia/Jakarta'}).format(date);}
  function shortDate(value){if(!value)return '—';const d=new Date(value.length===10?value+'T12:00:00':value);return isNaN(d)?value:new Intl.DateTimeFormat('id-ID',{day:'numeric',month:'short',year:'numeric',timeZone:state.config?.timezone||'Asia/Jakarta'}).format(d);}
  function showToast(message){const el=$('#toast');el.textContent=message;el.classList.add('show');clearTimeout(showToast.timer);showToast.timer=setTimeout(()=>el.classList.remove('show'),2800);}
  let topOverlayZ=40;
  function showOverlay(id){const el=$('#'+id);if(!el)return;el.style.zIndex=String(++topOverlayZ);el.classList.add('open');}
  function closeOverlay(id){const el=$('#'+id);if(!el)return;el.classList.remove('open');el.style.zIndex='';}
  function setStatus(message,live=true){$('#statusText').textContent=message;$('#apiDot').className='dot'+(live?' live':' warn');}
  function setSentenceLoading(active,message='Mengambil materi kalimat…'){
    state.sentenceLoading=active;
    const grid=$('#lessonGrid'),next=$('#nextSetBtn'),reset=$('#resetRotationBtn'),test=$('#testProvidersBtn');
    if(grid){
      grid.classList.toggle('is-loading',active);
      if(active){
        grid.setAttribute('aria-busy','true');
        let overlay=$('#sentenceLoadingOverlay');
        if(!overlay){
          overlay=document.createElement('div');overlay.id='sentenceLoadingOverlay';overlay.className='sentence-loading-overlay';overlay.setAttribute('role','status');overlay.setAttribute('aria-live','polite');
          overlay.innerHTML='<div class="sentence-loading-card"><span class="sentence-loader-ring" aria-hidden="true"></span><div class="sentence-loading-copy"><strong>Memuat kalimat<span class="sentence-loading-dots"></span></strong><span id="sentenceLoadingText"></span></div></div>';
          grid.appendChild(overlay);
        }
        const text=$('#sentenceLoadingText');if(text)text.textContent=message;
      }else{
        grid.removeAttribute('aria-busy');$('#sentenceLoadingOverlay')?.remove();
      }
    }
    if(next){
      next.disabled=active;
      next.setAttribute('aria-disabled',String(active));
      next.setAttribute('aria-busy',String(active));
      next.innerHTML=active?'<span class="spinner" aria-hidden="true"></span> Loading sentences…':'↻ Pick another set';
    }
    if(reset)reset.disabled=active;
    if(test)test.disabled=active;
  }
  function withTimeout(url,options={},ms=8000){const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),ms);return fetch(url,{...options,signal:controller.signal}).finally(()=>clearTimeout(timer));}

  // IndexedDB is intentionally kept compatible with earlier Daily English releases.
  function openDB(){return new Promise((resolve,reject)=>{const req=indexedDB.open(DB_NAME,DB_VERSION);req.onupgradeneeded=()=>{const db=req.result;for(const [name,keyPath] of [['sentences','id'],['vocabulary','key'],['meta','key'],['quizzes','id']])if(!db.objectStoreNames.contains(name))db.createObjectStore(name,{keyPath});};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
  function idbRequest(storeName,method,value){return new Promise((resolve,reject)=>{const tx=state.db.transaction(storeName,method==='get'?'readonly':'readwrite'),store=tx.objectStore(storeName);let req;if(method==='getAll')req=store.getAll();else if(method==='get')req=store.get(value);else if(method==='delete')req=store.delete(value);else if(method==='clear')req=store.clear();else req=store.put(value);req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);tx.onabort=()=>reject(tx.error||new Error('IndexedDB transaction aborted'));});}
  const idbGetAll=name=>idbRequest(name,'getAll');
  const idbGet=(name,key)=>idbRequest(name,'get',key);
  const idbPut=(name,value)=>idbRequest(name,'put',value);
  const idbDelete=(name,key)=>idbRequest(name,'delete',key);
  const idbClear=name=>idbRequest(name,'clear');

  const DEFAULT_CONFIG={timezone:'Asia/Jakarta',providers:{sentences:{enabled:true,name:'Tatoeba API',baseUrl:'https://api.tatoeba.org/v1/sentences',language:'eng',translationLanguage:'ind',minWords:8,maxWords:35,limit:300,timeoutMs:16000,requireDirectTranslation:true,requireApproved:true},dictionary:{enabled:true,baseUrl:'https://api.dictionaryapi.dev/api/v2/entries/en/',timeoutMs:8000},synonyms:{enabled:true,baseUrl:'https://api.datamuse.com/words',timeoutMs:7000},translation:{enabled:true,name:'Google Dictionary & Translate',baseUrl:'https://translate.googleapis.com/translate_a/single',source:'en',target:'id',timeoutMs:8000}},daily:{sentencesPerDay:3,avoidSimilarSentences:true,minPartsOfSpeech:4,maxPartsOfSpeech:7}};
  async function loadConfig(){try{localStorage.removeItem('daily-english-settings');}catch{}try{const r=await withTimeout('./config.json',{cache:'no-store'},4000);if(!r.ok)throw new Error(`config.json HTTP ${r.status}`);const file=await r.json();state.config={...DEFAULT_CONFIG,...file,providers:{...DEFAULT_CONFIG.providers,...(file.providers||{})},daily:{...DEFAULT_CONFIG.daily,...(file.daily||{})}};for(const key of Object.keys(DEFAULT_CONFIG.providers))state.config.providers[key]={...DEFAULT_CONFIG.providers[key],...(file.providers?.[key]||{})};$('#configStatus').className='notice success';$('#configStatus').textContent='Konfigurasi Tatoeba dan provider kamus berhasil dibaca. Tidak ada API key yang diperlukan.';}catch(error){state.config=structuredClone(DEFAULT_CONFIG);$('#configStatus').className='notice warn';$('#configStatus').textContent='config.json tidak dapat dibaca; konfigurasi default digunakan. Jalankan melalui localhost/hosting statis.';}renderProviders();}
  async function loadBank(){try{const r=await withTimeout('./data/sentences.json',{cache:'no-cache'},7000);if(!r.ok)throw new Error(`Sentence bank fallback HTTP ${r.status}`);const data=await r.json();if(!Array.isArray(data.sentences)||data.sentences.length<3)throw new Error('Format data/sentences.json tidak valid.');state.bank=data.sentences;}catch(error){console.warn('Local sentence fallback could not be loaded:',error);state.bank=[];}}
  function renderProviders(){const list=$('#providerList');const providers=state.config.providers;const descriptions=[['sentences','Tatoeba Sentence API','Bank kalimat Inggris dengan terjemahan Indonesia, contributor attribution, dan filter kualitas.'],['dictionary','Free Dictionary API','Definisi, kelas kata, fonetik, dan audio.'],['synonyms','Datamuse','Sinonim dan relasi kata sebagai pelengkap.'],['translation','Google Dictionary & Translate','Kamus dwibahasa dan terjemahan Inggris ke Indonesia.']];list.innerHTML=descriptions.map(([key,name,desc])=>`<div class="provider-row"><span><strong>${name}</strong><br><span class="meta">${desc}</span></span><span class="provider-state">${providers[key]?.enabled?'Enabled':'Disabled'}</span></div>`).join('');}

  function tokenize(text){return String(text).match(/[A-Za-z0-9]+(?:[’'][A-Za-z0-9]+)*(?:-[A-Za-z0-9]+)*|[^A-Za-z0-9]+/g)||[];}
  const COMMON_NOUN_GLOSSES={teacher:['guru','person'],teachers:['guru','group'],author:['penulis','person'],authors:['penulis','group'],protection:['perlindungan','thing'],interest:['kepentingan','thing'],interests:['kepentingan','thing'],production:['karya','thing'],productions:['karya','thing'],student:['siswa','person'],students:['para siswa','person'],child:['anak','person'],children:['anak-anak','person'],person:['orang','person'],people:['orang-orang','person'],man:['pria','person'],woman:['wanita','person'],boy:['anak laki-laki','person'],girl:['anak perempuan','person'],friend:['teman','person'],family:['keluarga','group'],parent:['orang tua','person'],mother:['ibu','person'],father:['ayah','person'],brother:['saudara laki-laki','person'],sister:['saudara perempuan','person'],doctor:['dokter','person'],nurse:['perawat','person'],artist:['seniman','person'],writer:['penulis','person'],worker:['pekerja','person'],leader:['pemimpin','person'],team:['tim','group'],book:['buku','thing'],house:['rumah','thing'],home:['rumah','thing'],school:['sekolah','place'],classroom:['ruang kelas','place'],garden:['taman','place'],city:['kota','place'],village:['desa','place'],country:['negara','place'],world:['dunia','thing'],problem:['masalah','thing'],question:['pertanyaan','thing'],answer:['jawaban','thing'],idea:['ide','thing'],story:['cerita','thing'],letter:['surat','thing'],message:['pesan','thing'],phone:['telepon','thing'],computer:['komputer','thing'],car:['mobil','thing'],road:['jalan','place'],street:['jalan','place'],river:['sungai','place'],mountain:['gunung','place'],tree:['pohon','thing'],bird:['burung','animal'],dog:['anjing','animal'],cat:['kucing','animal'],food:['makanan','thing'],water:['air','thing'],time:['waktu','thing'],day:['hari','thing'],night:['malam','thing'],week:['minggu','thing'],year:['tahun','thing'],job:['pekerjaan','thing'],work:['pekerjaan','thing'],life:['kehidupan','thing'],language:['bahasa','thing'],word:['kata','thing'],sentence:['kalimat','thing'],lesson:['pelajaran','thing'],floor:['lantai','thing'],dish:['piring','thing'],dishes:['piring','thing'],language:['bahasa','thing'],languages:['bahasa','thing'],room:['kamar','place'],cake:['kue','thing'],piano:['piano','thing'],homework:['pekerjaan rumah','thing']};
  const COMMON_ADJECTIVE_GLOSSES={little:'kecil',small:'kecil',big:'besar',large:'besar',young:'muda',old:'tua',new:'baru',good:'baik',kind:'baik hati',brave:'berani',clever:'cerdas',smart:'pintar',beautiful:'indah',handsome:'tampan',happy:'bahagia',sad:'sedih',friendly:'ramah',tired:'lelah',hungry:'lapar',curious:'penasaran',talented:'berbakat',cheerful:'ceria',important:'penting',quiet:'tenang',strong:'kuat',weak:'lemah',foreign:'asing',hardworking:'rajin',experienced:'berpengalaman',helpful:'suka menolong',careful:'berhati-hati',bright:'cerdas',wonderful:'luar biasa',nice:'baik; menyenangkan',lazy:'malas',honest:'jujur',polite:'sopan',patient:'sabar',creative:'kreatif',modern:'modern',ancient:'kuno',dangerous:'berbahaya',safe:'aman',famous:'terkenal',poor:'miskin',rich:'kaya',warm:'hangat',cold:'dingin',moral:'moral',material:'material',right:'benar'};
  const PHRASE_FIXED={
    'in front of':{type:'Prepositional phrase',meaning:'di depan',components:[['in','penanda hubungan tempat'],['front','bagian depan'],['of','penghubung ke objek berikutnya']]},
    'because of':{type:'Prepositional phrase',meaning:'karena',components:[['because','menunjukkan alasan'],['of','menghubungkan alasan dengan penyebab']]},
    'according to':{type:'Prepositional phrase',meaning:'menurut',components:[['according','sesuai atau berdasarkan'],['to','penghubung ke sumber atau acuan']]},
    'instead of':{type:'Prepositional phrase',meaning:'alih-alih',components:[['instead','sebagai pengganti'],['of','penghubung ke hal yang digantikan']]},
    'as well as':{type:'Conjunction phrase',meaning:'serta',components:[['as well','juga'],['as','penghubung tambahan']]},
    'such as':{type:'Prepositional phrase',meaning:'seperti',components:[['such','semacam atau seperti'],['as','penghubung contoh']]},
    'a lot of':{type:'Quantifier phrase',meaning:'banyak',components:[['a lot','jumlah yang besar'],['of','penghubung ke benda atau orang yang dihitung']]},
    'each other':{type:'Reciprocal pronoun phrase',meaning:'satu sama lain',components:[['each','masing-masing'],['other','yang lain']]},
    'one another':{type:'Reciprocal pronoun phrase',meaning:'satu sama lain',components:[['one','satu pihak'],['another','pihak yang lain']]},
    'look after':{type:'Phrasal verb',meaning:'merawat; menjaga',components:[['look','melihat atau memperhatikan'],['after','dalam konstruksi ini membentuk makna menjaga']]},
    'look for':{type:'Phrasal verb',meaning:'mencari',components:[['look','melihat atau memeriksa'],['for','menunjukkan sesuatu yang dicari']]},
    'take care of':{type:'Phrasal verb',meaning:'merawat',components:[['take care','memberi perhatian dan perawatan'],['of','menghubungkan tindakan dengan objek']]},
    'find out':{type:'Phrasal verb',meaning:'mencari tahu',components:[['find','menemukan'],['out','membentuk makna mengetahui atau mengungkap']]},
    'give up':{type:'Phrasal verb',meaning:'menyerah',components:[['give','memberi'],['up','membentuk makna berhenti atau menyerah']]},
    'get along':{type:'Phrasal verb',meaning:'rukun',components:[['get','berada atau menjadi'],['along','membentuk makna hubungan yang berjalan baik']]},
    'do not':{type:'Negative verb phrase',meaning:'tidak; digunakan untuk menyangkal tindakan pada kalimat sekarang',components:[['do','kata kerja bantu untuk membentuk kalimat'],['not','penanda negasi atau penyangkalan']]},
    'does not':{type:'Negative verb phrase',meaning:'tidak; bentuk penyangkalan untuk subjek orang ketiga tunggal',components:[['does','kata kerja bantu untuk subjek orang ketiga tunggal'],['not','penanda negasi atau penyangkalan']]},
    'did not':{type:'Negative verb phrase',meaning:'tidak; bentuk penyangkalan untuk kalimat lampau',components:[['did','kata kerja bantu bentuk lampau'],['not','penanda negasi atau penyangkalan']]},
    'in order to':{type:'Infinitive phrase',meaning:'untuk',components:[['in order','dengan tujuan'],['to','penanda infinitif sebelum tindakan']]},
    'as soon as':{type:'Conjunction phrase',meaning:'segera setelah',components:[['as soon','secepat'],['as','penghubung waktu']]},
    'even though':{type:'Conjunction phrase',meaning:'meskipun',components:[['even','memberi penekanan'],['though','meskipun']]},
    'at least':{type:'Adverb phrase',meaning:'setidaknya',components:[['at','bagian dari ungkapan tetap'],['least','jumlah atau tingkat paling sedikit']]},
    'for example':{type:'Discourse phrase',meaning:'misalnya',components:[['for','bagian dari ungkapan tetap'],['example','contoh']]},
    'for instance':{type:'Discourse phrase',meaning:'misalnya',components:[['for','bagian dari ungkapan tetap'],['instance','contoh atau kejadian']]},
    'in the end':{type:'Adverb phrase',meaning:'pada akhirnya',components:[['in','bagian dari ungkapan tetap'],['the end','bagian akhir']]},
    'of course':{type:'Discourse phrase',meaning:'tentu saja',components:[['of','bagian dari ungkapan tetap'],['course','membentuk ekspresi kepastian']]},
    'by the way':{type:'Discourse phrase',meaning:'ngomong-ngomong',components:[['by','bagian dari ungkapan tetap'],['the way','membentuk pengalih atau tambahan topik']]},
    'in addition to':{type:'Prepositional phrase',meaning:'selain',components:[['in addition','sebagai tambahan'],['to','penghubung ke hal yang ditambahkan']]},
    'on the other hand':{type:'Discourse phrase',meaning:'di sisi lain',components:[['on','bagian dari ungkapan tetap'],['the other hand','sudut pandang atau sisi yang berbeda']]},
    'a number of':{type:'Quantifier phrase',meaning:'sejumlah',components:[['a number','sejumlah'],['of','penghubung ke hal yang dihitung']]},
    'in case of':{type:'Prepositional phrase',meaning:'jika terjadi',components:[['in case','dalam keadaan atau kemungkinan'],['of','penghubung ke keadaan tersebut']]},
    'in charge of':{type:'Adjective phrase',meaning:'bertanggung jawab atas',components:[['in charge','bertanggung jawab'],['of','penghubung ke hal yang menjadi tanggung jawab']]},
    'take part in':{type:'Verb phrase',meaning:'ikut serta',components:[['take part','ikut ambil bagian'],['in','penghubung ke kegiatan']]},
    'thank you':{type:'Expression phrase',meaning:'terima kasih',components:[['thank','berterima kasih'],['you','kamu / Anda']]},
    'thanks a lot':{type:'Expression phrase',meaning:'terima kasih banyak',components:[['thanks','terima kasih'],['a lot','banyak']]},
    'excuse me':{type:'Expression phrase',meaning:'permisi; maaf',components:[['excuse','maafkan'],['me','saya']]},
    'the one':{type:'Pronoun phrase',meaning:'yang itu; orang atau hal yang dimaksud',components:[['the','penentu tertentu'],['one','satu pihak atau hal']]},
    'the ones':{type:'Pronoun phrase',meaning:'yang itu (jamak)',components:[['the','penentu tertentu'],['ones','pihak atau hal-hal yang dimaksud']]},
    'square root':{type:'Noun phrase',meaning:'akar kuadrat',components:[['square','kuadrat / pangkat dua'],['root','akar']]}
  };
  const PHRASE_VERB_FORMS={need:{forms:['need','needs','needed'],type:'Verb phrase · necessity',meaning:'perlu',synonyms:['have to','must']},have:{forms:['have','has','had'],type:'Verb phrase · obligation',meaning:'harus',synonyms:['need to','must']},learn:{forms:['learn','learns','learned','learnt','learning'],type:'Verb phrase · infinitive construction',meaning:'belajar untuk',synonyms:[]},want:{forms:['want','wants','wanted','wanting'],type:'Verb phrase · infinitive construction',meaning:'ingin',synonyms:['wish to','would like to']},try:{forms:['try','tries','tried','trying'],type:'Verb phrase · infinitive construction',meaning:'mencoba',synonyms:['attempt to']},plan:{forms:['plan','plans','planned','planning'],type:'Verb phrase · infinitive construction',meaning:'berencana',synonyms:['intend to']}};
  // Exact, reviewed translations for multi-word units. These are translations, not usage explanations.
  const PHRASE_EXACT_TRANSLATIONS={
    'the right to':{meaning:'hak untuk',phraseType:'Noun phrase · entitlement'},
    'sweeping the floor':{meaning:'menyapu lantai',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'washing the dishes':{meaning:'mencuci piring',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'doing the dishes':{meaning:'mencuci piring',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'mopping the floor':{meaning:'mengepel lantai',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'studying foreign languages':{meaning:'mempelajari bahasa asing',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'learning english':{meaning:'belajar bahasa Inggris',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'reading a book':{meaning:'membaca buku',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'writing a letter':{meaning:'menulis surat',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'cleaning the room':{meaning:'membersihkan kamar',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'making a cake':{meaning:'membuat kue',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'playing the piano':{meaning:'memainkan piano',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'discussing foreign languages':{meaning:'membahas bahasa asing',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'studying a foreign language':{meaning:'mempelajari bahasa asing',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'sweeping the room':{meaning:'menyapu ruangan',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'doing the laundry':{meaning:'mencuci pakaian',phraseType:'Gerund phrase',partOfSpeech:'phrase'},
    'taking a shower':{meaning:'mandi',phraseType:'Gerund phrase',partOfSpeech:'phrase'}
  };
  const PHRASE_EXACT_KEYS=Object.keys(PHRASE_EXACT_TRANSLATIONS).sort((a,b)=>b.split(' ').length-a.split(' ').length);
  const KINSHIP_GLOSSES={brother:'saudara laki-laki',sister:'saudara perempuan',mother:'ibu',father:'ayah',son:'anak laki-laki',daughter:'anak perempuan',uncle:'paman',aunt:'bibi',cousin:'sepupu',grandfather:'kakek',grandmother:'nenek'};
  const POSSESSOR_GLOSSES={husband:'suami',wife:'istri',author:'penulis',father:'ayah',mother:'ibu',parent:'orang tua',parents:'orang tua',friend:'teman',son:'anak laki-laki',daughter:'anak perempuan'};
  const PHRASE_FIXED_KEYS=[...new Set([...Object.keys(PHRASE_FIXED),...PHRASE_EXACT_KEYS])].sort((a,b)=>b.split(' ').length-a.split(' ').length);
  const PHRASE_AUX_FORMS=new Set(['am','is','are','was','were']);
  function phraseNorm(value){return String(value||'').toLowerCase().replace(/[’']/g,"'").replace(/[^a-z0-9' ]/g,' ').replace(/\s+/g,' ').trim();}
  const COLLOCATION_PHRASES=[
    'all of a sudden','as a matter of fact','at the same time','in the middle of','once in a while',
    'at the moment','in the meantime','on the whole','sooner or later','more or less','now and then',
    'out of breath','out of control','out of order','out of place','out of reach','out of sight','out of stock','out of time','out of work','out of date','out of luck','out of nowhere','out of the question',
    'in a hurry','in a rush','in a way','in a sense','in a mess','in a mood','in a row','in a word','in a moment','in a minute','in a second','in a while','in a flash',
    'for a while','for a moment','for a living',
    'in time','on time','in fact','in general','in particular','in detail','in brief','in short','in total','in advance','in public','in private','in person','in danger','in trouble','in doubt','in vain','in turn','in return','in common','in touch','in mind','in sight','in place','in order','in effect','in practice','in theory','in truth','in reality','in progress','in charge','in control','in tears','in pain','in love','in peace','in silence','in surprise','in shock','in debt','in cash','in stock','in line','in half','in part','in full',
    'on purpose','on foot','on fire','on sale','on duty','on leave','on holiday','on vacation','on board','on track','on target','on schedule','on average',
    'at once','at first','at last','at most','at best','at worst','at all','at times','at present','at work','at home','at school','at night','at noon','at midnight','at dawn','at dusk','at ease','at peace','at war','at risk','at random','at length','at hand',
    'by chance','by accident','by mistake','by heart','by hand','by far','by now','by then',
    'for sure','for free','for fun','for good','for now','for once','for ages'
  ].sort((a,b)=>b.split(' ').length-a.split(' ').length);
  const DIRECTIONAL_PARTICLES=new Set(['home','back','away','ahead','aside','apart','together','abroad','upstairs','downstairs','indoors','outdoors','forward']);
  const PHRASAL_PARTICLES=new Set(['up','down','out','off','over']);
  const PHRASAL_VERB_BASES=new Set(['get','go','come','take','make','give','put','keep','hold','set','turn','look','find','bring','carry','pick','work','break','call','check','clean','cut','drop','fall','fill','grow','hang','hurry','calm','slow','move','pass','pay','run','send','show','shut','sit','stand','start','stay','step','stop','switch','talk','throw','try','wake','walk','wash','watch','wear','write','arrive','return','head']);
  const STATE_LINKING_VERBS=new Set(['get','become','feel','stay','keep','turn','grow']);
  const STATE_ADJECTIVES=new Set(['ready','lost','married','dressed','tired','angry','hurt','stuck','bored','excited','worried','better','worse','dark','cold','warm','quiet','busy','hungry','sick','wet','dry','late','early']);
  const STATE_PREPOSITIONS=new Set(['in','on','at','by','for','under','without']);
  const NON_BASE_VERBS=new Set(['am','is','are','was','were','been','being','has','had','does','did','went','gone','saw','seen','made','found','left','felt','kept','held','told','built','chose','chosen','rose','risen','drove','driven','took','taken','gave','given','grew','grown','knew','known','spoke','spoken','ate','eaten','wrote','written','bought','brought','thought','taught','learnt','ran','sat','stood','heard','meant','met','began','begun','drank','drunk','slept','sang','sung','flew','flown','came','got','gotten','can','could','may','might','must','shall','should','will','would']);
  const DEGREE_ADVERBS=new Set(['too','very','so','quite','rather','extremely','really','pretty','fairly','highly','deeply','completely','totally','absolutely','incredibly','especially','particularly','slightly','somewhat']);
  const DEGREE_QUANTIFIERS=new Set(['many','much','few','little','far','long','late','early','fast','hard','well','often','soon']);
  const CONTRACTION_BASES=new Set(['he','she','it','that','there','here','what','who','where','when','how','why','let']);
  const POSSESSIVE_NON_NOUNS=new Set(['a','an','the','not','been','being','going','got','getting','very','so','too','quite','always','never','just','already','still','here','there','in','on','at','to','for','from','with','by','as','about','into','over','under','up','down','out','off','and','or','but']);
  const PRENOMINAL_MODIFIERS=new Set(['only','same','next','last','first','second','third','other','own','whole','entire','main','major','minor','single','double','final','initial','current','previous','following','former','latter','original','local','global','public','private','general','special','specific','common','usual','normal','regular','real','true','false','wrong','best','better','worst','worse','extra','free','full','empty','exact','mere','sheer','upper','lower','inner','outer','top','bottom','front','back','middle','central','early','late']);
  function verbLemmaForPhrase(token){
    const irregular={getting:'get',got:'get',gotten:'get',going:'go',went:'go',gone:'go',coming:'come',came:'come',taking:'take',took:'take',taken:'take',making:'make',made:'make',giving:'give',gave:'give',given:'give',putting:'put',keeping:'keep',kept:'keep',holding:'hold',held:'hold',setting:'set',running:'run',ran:'run',sitting:'sit',sat:'sit',standing:'stand',stood:'stand',waking:'wake',woke:'wake',woken:'wake',falling:'fall',fell:'fall',fallen:'fall',growing:'grow',grew:'grow',grown:'grow',becoming:'become',became:'become',bringing:'bring',brought:'bring',sending:'send',sent:'send',breaking:'break',broke:'break',broken:'break',hanging:'hang',hung:'hang',writing:'write',wrote:'write',written:'write',throwing:'throw',threw:'throw',thrown:'throw',showing:'show',showed:'show',shown:'show',paying:'pay',paid:'pay',trying:'try',tried:'try',hurrying:'hurry',hurried:'hurry',carrying:'carry',carried:'carry',staying:'stay',stayed:'stay',arriving:'arrive',arrived:'arrive',returning:'return',returned:'return',heading:'head',headed:'head',moving:'move',moved:'move',turning:'turn',turned:'turn',looking:'look',looked:'look',feeling:'feel',felt:'feel',leaving:'leave',left:'leave'};
    return irregular[token]||guessLemma(token);
  }
  function getPhraseMatchAt(words,index,w){
    const take=(count,kind,phraseType='')=>({count,kind,phraseType});
    const determiners=new Set(['the','a','an','this','that','these','those','my','your','his','her','its','our','their']);
    const isLikelyVerbToken=tok=>{
      if(!tok)return false;
      if(POS_WORDS?.verb?.has(tok)||POS_WORDS?.verb?.has(guessLemma(tok)))return true;
      return /(?:ing|ed|ify|ize|ise)$/.test(tok)&&!COMMON_ADJECTIVE_GLOSSES[tok]&&!POS_WORDS?.adjective?.has(tok);
    };
    const isLikelyAdjective=(tok,nextTok)=>{
      if(!tok||!nextTok)return false;
      const nextReserved=new Set([...determiners,'and','or','but','to','of','in','on','at','for','from','with','by','is','are','was','were','will','would','can','could','should','has','have','had']);
      if(nextReserved.has(nextTok)||POS_WORDS?.preposition?.has(nextTok)||POS_WORDS?.conjunction?.has(nextTok)||POS_WORDS?.pronoun?.has(nextTok)||isLikelyVerbToken(nextTok))return false;
      if(COMMON_ADJECTIVE_GLOSSES[tok]||POS_WORDS?.adjective?.has(tok)||PRENOMINAL_MODIFIERS.has(tok))return true;
      if(tok.includes('-')&&!COMMON_NOUN_GLOSSES[tok])return true;
      return /(?:ous|ful|less|able|ible|ive|ic|ish|ary|layered|colored|shaped|sized)$/.test(tok);
    };
    // Possessive units: "France's currency", "husband's brother", "my husband's brother", "the company's new policy".
    const ownerIndex=determiners.has(w[index])?index+1:index;
    const ownerToken=w[ownerIndex]||'';
    const ownerBase=ownerToken.replace(/['’]s$/,'');
    const afterOwner=w[ownerIndex+1]||'';
    if(/^[a-z]+['’]s$/.test(ownerToken)&&!CONTRACTION_BASES.has(ownerBase)&&afterOwner&&!POSSESSIVE_NON_NOUNS.has(afterOwner)&&!POS_WORDS?.pronoun?.has(afterOwner)&&!POS_WORDS?.preposition?.has(afterOwner)&&!POS_WORDS?.conjunction?.has(afterOwner)&&!isLikelyVerbToken(afterOwner)){
      let end=ownerIndex+1;
      if(isLikelyAdjective(afterOwner,w[end+1]))end++;
      if(KINSHIP_GLOSSES[w[end]]&&!isLikelyAdjective(afterOwner,w[end+1]))return take(end-index+1,'possessive-kinship','Possessive noun phrase');
      return take(end-index+1,'possessive-phrase','Possessive noun phrase');
    }
    if(w[index]==='would'&&w[index+1]==='like'&&w[index+2]==='to')return take(3,'would like to','Polite verb phrase');
    if(w[index]==='there'&&['is','are','was','were'].includes(w[index+1]))return take(2,'there-be','Existential construction');
    if(PHRASE_AUX_FORMS.has(w[index])&&w[index+1]==='able'&&w[index+2]==='to')return take(3,'be able to','Ability phrase');
    if(PHRASE_AUX_FORMS.has(w[index])&&w[index+1]==='used'&&w[index+2]==='to')return take(3,'be used to','Adjective phrase');
    if(PHRASE_VERB_FORMS.need.forms.includes(w[index])&&w[index+1]==='to')return take(2,'need to','Verb phrase');
    if(PHRASE_VERB_FORMS.have.forms.includes(w[index])&&w[index+1]==='to')return take(2,'have to','Verb phrase');
    for(const kind of ['learn','want','try','plan'])if(PHRASE_VERB_FORMS[kind].forms.includes(w[index])&&w[index+1]==='to')return take(2,`${kind} to`,'Verb phrase');
    if(w[index]==='used'&&w[index+1]==='to')return take(2,'used to','Habitual verb phrase');
    for(const phrase of PHRASE_FIXED_KEYS){
      const parts=phrase.split(' ');if(parts.every((part,j)=>w[index+j]===part))return take(parts.length,phrase,'Expression phrase');
    }
    for(const phrase of COLLOCATION_PHRASES){
      const parts=phrase.split(' ');if(parts.every((part,j)=>w[index+j]===part))return take(parts.length,'collocation','Prepositional phrase');
    }
    // Degree adverb + adjective/quantifier (e.g. "too small", "very good", "so many") or adjective + "enough".
    const nextW=w[index+1]||'';
    if(DEGREE_ADVERBS.has(w[index])&&nextW){
      const isAdjWord=!!COMMON_ADJECTIVE_GLOSSES[nextW]||POS_WORDS?.adjective?.has(nextW)||DEGREE_QUANTIFIERS.has(nextW)||/(?:ous|ful|less|able|ible|ive|ic|ish|ary|ent|ant)$/.test(nextW);
      if(isAdjWord)return take(2,'degree-adj','Adjective phrase');
    }
    if(nextW==='enough'&&(COMMON_ADJECTIVE_GLOSSES[w[index]]||POS_WORDS?.adjective?.has(w[index])||POS_WORDS?.adverb?.has(w[index])||DEGREE_QUANTIFIERS.has(w[index]))){
      return take(2,'degree-adj','Adjective phrase');
    }
    // To-infinitive: "to learn", "to solve", "to understand", "to be", "to organize" (excluding prepositional "to + determiner/pronoun/noun").
    if(w[index]==='to'&&nextW){
      const nextRaw=words[index+1]?.value||'';
      const isMidSentenceProper=index>0&&/^[A-Z]/.test(nextRaw);
      const isBaseVerb=(POS_WORDS?.verb?.has(nextW)||/(?:ize|ise|ify|ate)$/.test(nextW))&&!NON_BASE_VERBS.has(nextW)&&!/(?:ing|ed)$/.test(nextW)&&guessLemma(nextW)===nextW;
      if(!isMidSentenceProper&&!determiners.has(nextW)&&!POS_WORDS?.pronoun?.has(nextW)&&isBaseVerb){
        return take(2,'to-infinitive','Infinitive verb phrase');
      }
    }
    // General preposition + bare state/abstract noun (e.g. "in use", "on hold", "under control", "for sale", "at fault").
    if(STATE_PREPOSITIONS.has(w[index])&&nextW){
      const nextRaw=words[index+1]?.value||'';
      const isMidSentenceProper=index>0&&/^[A-Z]/.test(nextRaw);
      const thirdW=w[index+2]||'';
      const thirdIsBoundary=!thirdW||POS_WORDS?.preposition?.has(thirdW)||POS_WORDS?.conjunction?.has(thirdW)||POS_WORDS?.adverb?.has(thirdW)||POS_WORDS?.pronoun?.has(thirdW)||isLikelyVerbToken(thirdW)||DIRECTIONAL_PARTICLES.has(thirdW)||PHRASAL_PARTICLES.has(thirdW);
      const auxVerbs=new Set(['am','is','are','was','were','be','been','being','has','have','had','do','does','did','can','could','will','would','shall','should','may','might','must']);
      const nextIsExcluded=determiners.has(nextW)||POS_WORDS?.pronoun?.has(nextW)||POS_WORDS?.preposition?.has(nextW)||POS_WORDS?.conjunction?.has(nextW)||POS_WORDS?.adverb?.has(nextW)||auxVerbs.has(nextW)||/(?:ing|ed|ly)$/.test(nextW);
      const nextIsSingularOrMass=!nextW.endsWith('s')||/(?:ss|us|is)$/.test(nextW);
      if(!isMidSentenceProper&&!nextIsExcluded&&nextIsSingularOrMass&&thirdIsBoundary&&nextW.length>1){
        return take(2,'collocation','Prepositional phrase');
      }
    }
    // General verb + directional/state collocation rule (e.g. "getting home", "get ready", "come back", "wake up").
    const vLemma=verbLemmaForPhrase(w[index]);
    if(PHRASAL_VERB_BASES.has(vLemma)&&(DIRECTIONAL_PARTICLES.has(nextW)||PHRASAL_PARTICLES.has(nextW))){
      return take(2,'verb-collocation','Verb phrase');
    }
    if(STATE_LINKING_VERBS.has(vLemma)&&STATE_ADJECTIVES.has(nextW)){
      return take(2,'verb-state','Verb phrase');
    }
    // Group a determiner with its complete noun phrase (including compound nouns like "the square root").
    if(!determiners.has(w[index]))return null;
    const isCompoundModifier=(tok,nextTok)=>{
      if(!tok||!nextTok||nextTok.length<=1)return false;
      const nonNoun=new Set([...determiners,'and','or','but','to','of','in','on','at','for','from','with','by','that','which','who','whom','whose','where','when','why','how','not','no','yes','too','also','only','just','even','very','quite','so']);
      if(nonNoun.has(tok)||nonNoun.has(nextTok))return false;
      if(DIRECTIONAL_PARTICLES.has(nextTok)||PHRASAL_PARTICLES.has(nextTok)||DIRECTIONAL_PARTICLES.has(tok)||PHRASAL_PARTICLES.has(tok))return false;
      if(POS_WORDS?.preposition?.has(nextTok)||POS_WORDS?.conjunction?.has(nextTok)||POS_WORDS?.pronoun?.has(nextTok)||POS_WORDS?.adverb?.has(nextTok))return false;
      if(isLikelyVerbToken(nextTok)||COMMON_ADJECTIVE_GLOSSES[nextTok]||POS_WORDS?.adjective?.has(nextTok))return false;
      if(POS_WORDS?.preposition?.has(tok)||POS_WORDS?.conjunction?.has(tok)||POS_WORDS?.pronoun?.has(tok)||POS_WORDS?.adverb?.has(tok)||isLikelyVerbToken(tok))return false;
      return true;
    };
    let j=index+1,modifierCount=0;
    while(j<w.length&&modifierCount<4){
      if(COMMON_ADJECTIVE_GLOSSES[w[j]]||isLikelyAdjective(w[j],w[j+1])||isCompoundModifier(w[j],w[j+1])){j++;modifierCount++;continue;}
      if(w[j]==='and'&&(COMMON_ADJECTIVE_GLOSSES[w[j+1]]||isLikelyAdjective(w[j+1],w[j+2]))){j+=2;modifierCount++;continue;}
      break;
    }
    const candidate=w[j]||'';
    const reserved=new Set([...determiners,'and','or','but','to','of','in','on','at','for','from','with','by','the','a','an']);
    const knownNonNoun=POS_WORDS?.verb?.has(candidate)||POS_WORDS?.adverb?.has(candidate)||POS_WORDS?.pronoun?.has(candidate)||POS_WORDS?.preposition?.has(candidate)||POS_WORDS?.conjunction?.has(candidate);
    const likelyNoun=!!COMMON_NOUN_GLOSSES[candidate]||(!reserved.has(candidate)&&!knownNonNoun&&!COMMON_ADJECTIVE_GLOSSES[candidate]&&candidate.length>2);
    if(j<w.length&&likelyNoun&&!words.slice(index,j+1).some(x=>x.value.includes("'")))return take(j-index+1,'noun-phrase','Noun phrase');
    return null;
  }
  function findSentencePhrases(text){
    const words=[...String(text).matchAll(/[A-Za-z]+(?:[’'][A-Za-z]+)?(?:-[A-Za-z]+)?/g)].map(m=>({value:m[0],start:m.index,end:m.index+m[0].length}));
    const phrases=[],normalizedWords=words.map(x=>x.value.toLowerCase().replace(/[’']/g,"'"));
    for(let i=0;i<words.length;){const match=getPhraseMatchAt(words,i,normalizedWords);if(match){const first=words[i],last=words[i+match.count-1];const phrase=text.slice(first.start,last.end);phrases.push({start:first.start,end:last.end,text:phrase,kind:match.kind,phraseType:match.phraseType||''});i+=match.count;}else i++;}
    return phrases;
  }
  function renderPlainSentence(text,context){return tokenize(text).map(part=>/^[A-Za-z0-9]/.test(part)?`<button class="word" type="button" data-word="${escapeHTML(part)}" data-context="${escapeHTML(context||text)}">${escapeHTML(part)}</button>`:escapeHTML(part)).join('');}
  function renderSentence(text,context=''){
    const source=String(text),phrases=findSentencePhrases(source);if(!phrases.length)return renderPlainSentence(source,context);
    let cursor=0,html='';for(const phrase of phrases){html+=renderPlainSentence(source.slice(cursor,phrase.start),context||source);html+=`<button class="word phrase-word" type="button" data-phrase="${escapeHTML(phrase.text)}" data-context="${escapeHTML(context||source)}" aria-label="Open phrase ${escapeHTML(phrase.text)}">${escapeHTML(phrase.text)}</button>`;cursor=phrase.end;}html+=renderPlainSentence(source.slice(cursor),context||source);return html;
  }
  function levelLabel(level){return LEVELS[level]?.label||'Learning';}
  function similarity(a,b){const stop=new Set(['the','a','an','and','or','but','if','although','because','while','to','of','in','on','at','for','from','with','by','is','are','was','were','be','been','being','it','he','she','they','we','you','i','his','her','their','our']);const words=s=>new Set((s.toLowerCase().match(/[a-z']+/g)||[]).map(norm).filter(x=>x.length>2&&!stop.has(x)));const A=words(a),B=words(b);if(!A.size||!B.size)return 0;let overlap=0;for(const x of A)if(B.has(x))overlap++;const j=overlap/(A.size+B.size-overlap);const grams=s=>{const t=(s.toLowerCase().match(/[a-z']+/g)||[]).map(norm);const out=new Set();for(let i=0;i<t.length-2;i++)out.add(t.slice(i,i+3).join(' '));return out;};const GA=grams(a),GB=grams(b);let common=0;for(const x of GA)if(GB.has(x))common++;const tri=GA.size&&GB.size?common/(GA.size+GB.size-common):0;return Math.max(j,tri*.9);}
  function usedBankIds(){return new Set(state.sentences.filter(s=>s.source==='curated'&&s.bankId&&(s.cycle??0)===state.rotationCycle).map(s=>s.bankId));}
  function usedTatoebaIds(){return new Set(state.sentences.filter(s=>s.source==='tatoeba'&&(s.lastUsedCycle??s.cycle??0)===state.rotationCycle).map(s=>String(s.sourceSentenceId||s.tatoebaId||'')));}
  function shuffle(items){const a=[...items];for(let i=a.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
  const POS_WORDS={
    pronoun:new Set('i me my mine myself we us our ours ourselves you your yours yourself yourselves he him his himself she her hers herself it its itself they them their theirs themselves this that these those who whom whose which what whoever whatever somebody someone anyone anybody nobody everyone everybody each either neither many few several one another all some none both'.split(' ')),
    conjunction:new Set('and but or nor for yet so although because since unless while whereas if when once as than that whether though whereas whenever wherever'.split(' ')),
    preposition:new Set('about above across after against along among around at before behind below beneath beside between beyond by despite down during except for from in inside into like near of off on onto out outside over past per since through throughout till to toward under underneath until up upon via within without'.split(' ')),
    adverb:new Set('very quite too also often always never not now then here there away well fast hard almost already still soon today yesterday tomorrow perhaps rather extremely quite rather just even only again together instead however therefore otherwise carefully quickly slowly quietly beautifully confidently patiently happily secretly suddenly remarkably eagerly gently softly loudly clearly usually sometimes rarely frequently'.split(' ')),
    adjective:new Set('able afraid angry bad beautiful big brave bright busy careful cheerful clean clever cold comfortable complex creative curious dangerous dark deep different difficult dirty early easy enormous excited exhausted expensive fair famous fast friendly frightened fresh full funny gentle good great happy hard healthy heavy high honest hungry important intelligent interesting kind large little long loud lovely lucky modern mysterious narrow natural new nice old poor pretty quick quiet rare ready rich safe short simple slow small smart soft strange strong successful sweet tall talented tired tiny unusual useful valuable warm weak wet wide wise young wooden ambitious experienced graceful crowded relaxing colorful abandoned'.split(' ')),
    verb:new Set('am is are was were be being been have has had do does did can could may might must shall should will would say says said go goes went gone get gets got make makes made know knows knew known think thinks thought take takes took taken see sees saw seen come comes came give gives gave given find finds found tell tells told become became leave left feel felt put bring brought begin began begun keep kept hold held write wrote written stand stood hear heard let mean meant set meet met run ran sit sat speak spoke spoken read eat ate eaten drink drank sleep slept walk walks walked walking talk talks talked work works worked play plays played plays playing help helps helped helping use uses used using want wants wanted need needs needed like likes liked love loves loved move moves moved moving live lives lived look looks looked looked watch watches watched follow follows followed wait waits waited turn turns turned start starts started stop stops stopped open opens opened close closes closed show shows showed showed explain explains explained present presents presented prepare prepares prepared repair repairs repaired carry carries carried chase chases chased disappear disappears disappeared approach approaches approached smell smells smelled record records recorded examine examines examined guide guides guided remain remains remained welcome welcomes welcomed listen listens listened laugh laughs laughed sing sings sang sung fly flies flew flown run runs ran builds build built create creates created discover discovers discovered compare compares compared improve improves improved understand understands understood learn learns learned learnt teach teaches taught choose chooses chose chosen decide decides decided provide provides provided happen happens happened seem seems seemed appear appears appeared become becomes became'.split(' '))
  };
  function partsOfSpeechRange(){
    const daily=state.config?.daily||{};
    const minRaw=Number(daily.minPartsOfSpeech??4);
    const maxRaw=Number(daily.maxPartsOfSpeech??7);
    const min=Math.max(1,Math.min(7,Number.isFinite(minRaw)?Math.floor(minRaw):4));
    const max=Math.max(min,Math.min(7,Number.isFinite(maxRaw)?Math.floor(maxRaw):7));
    return {min,max};
  }
  function meetsPartsOfSpeechRange(textOrParts){
    const count=Array.isArray(textOrParts)?textOrParts.length:detectPartsOfSpeech(textOrParts).length;
    const {min,max}=partsOfSpeechRange();
    return count>=min&&count<=max;
  }
  function tatoebaPoolCacheKey(date=localDate()){
    const {min,max}=partsOfSpeechRange();
    return `tatoeba-pool:${min}-${max}:${date}`;
  }
  function detectPartsOfSpeech(text){
    const words=(String(text).match(/[A-Za-z]+(?:'[A-Za-z]+)?/g)||[]).map(w=>w.toLowerCase().replace(/[’']/g,''));
    const found=new Set();
    const isVerb=w=>POS_WORDS.verb.has(w)||POS_WORDS.verb.has(guessLemma(w))||/(ed|ing)$/.test(w);
    const isAdj=w=>POS_WORDS.adjective.has(w)||/(ous|ful|less|able|ible|ive|al|ic|ish|ary|ent|ant)$/.test(w);
    const isAdv=w=>POS_WORDS.adverb.has(w)||/ly$/.test(w);
    for(let i=0;i<words.length;i++){
      const w=words[i],prev=words[i-1]||'',next=words[i+1]||'';
      if(POS_WORDS.pronoun.has(w))found.add('pronoun');
      if(POS_WORDS.conjunction.has(w))found.add('conjunction');
      if(POS_WORDS.preposition.has(w))found.add('preposition');
      if(isAdv(w)&&!isAdj(w))found.add('adverb');
      if(isAdj(w))found.add('adjective');
      if(isVerb(w)||(['am','is','are','was','were','be','been','being','has','have','had','do','does','did','will','would','can','could','may','might','must','shall','should'].includes(w)&&next))found.add('verb');
      const determiner=['the','a','an','this','that','these','those','my','your','his','her','its','our','their','some','any','each','every','no','many','few','several'].includes(prev);
      const afterAdj=isAdj(prev);
      const afterPrep=POS_WORDS.preposition.has(prev);
      const nounSuffix=/(tion|sion|ment|ness|ity|ship|ance|ence|ism|ist|hood|ure)$/.test(w);
      const proper=/^[A-Z]/.test((String(text).match(/[A-Za-z]+/g)||[])[i]||'');
      if(nounSuffix||((determiner||afterAdj||afterPrep)&&!isVerb(w)&&!isAdj(w)&&!POS_WORDS.pronoun.has(w)&&!POS_WORDS.preposition.has(w)&&!POS_WORDS.conjunction.has(w)))found.add('noun');
    }
    return [...found];
  }
  function classifyDifficulty(text){
    const words=(String(text).match(/[A-Za-z]+(?:'[A-Za-z]+)?/g)||[]),lower=String(text).toLowerCase(),count=words.length;
    let complexity=0;
    if(/\b(although|whereas|unless|provided|nevertheless|consequently|whereby|notwithstanding|despite)\b/.test(lower))complexity+=2;
    if(/\b(who|whom|whose|which|where|that)\b/.test(lower))complexity++;
    if(/\b(had|has|have|was|were|is|are)\b.{1,45}\b(been|being|by)\b/.test(lower))complexity++;
    if(/[;:]/.test(text)||/\b(if|even though|as long as|in order to)\b/.test(lower))complexity++;
    if(count<=12&&complexity<=1)return 'easy';
    if(count<=19&&complexity<=2)return 'intermediate';
    return 'advanced';
  }
  function isTooSimilarToHistory(candidate,chosenTexts){
    if(!state.config.daily.avoidSimilarSentences)return false;
    const history=state.sentences.filter(old=>old.text);
    return history.some(old=>similarity(candidate.text,old.text)>=.52)||chosenTexts.some(text=>similarity(candidate.text,text)>=.52);
  }
  function chooseCandidate(level,used,chosenTexts){const list=shuffle(state.bank.filter(s=>s.level===level&&!used.has(s.id)));return list.find(s=>meetsPartsOfSpeechRange(s.text)&&!isTooSimilarToHistory(s,chosenTexts))||null;}
  function mapTatoebaSentence(raw){
    if(!raw||raw.lang!=='eng'||raw.is_unapproved===true||!raw.owner||raw.license==='PROBLEM'||!raw.text||!raw.id)return null;
    const translations=Array.isArray(raw.translations)?raw.translations:[];
    const translation=translations.find(t=>t.lang==='ind'&&t.is_direct===true&&t.is_unapproved!==true&&!!t.owner&&t.license!=='PROBLEM'&&typeof t.text==='string'&&t.text.trim());
    if(!translation)return null;
    const parts=detectPartsOfSpeech(raw.text),level=classifyDifficulty(raw.text);
    return {id:`tatoeba-${raw.id}`,source:'tatoeba',sourceSentenceId:String(raw.id),text:raw.text.trim(),translation:translation.text.trim(),level,topic:'Tatoeba community sentence',partsOfSpeech:parts,posCoverage:parts.length,wordCount:(raw.text.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g)||[]).length,sourceAuthor:raw.owner,sourceLicense:raw.license||'License not supplied',sourceUrl:`https://tatoeba.org/en/sentences/show/${raw.id}`,translationAuthor:translation.owner,translationLicense:translation.license||'License not supplied',translationId:translation.id||null,translationUrl:translation.id?`https://tatoeba.org/en/sentences/show/${translation.id}`:null};
  }
  async function fetchTatoebaPool(refresh=false){
    const provider=state.config.providers.sentences;if(!provider?.enabled)return [];
    const date=localDate(),cacheKey=tatoebaPoolCacheKey(date),cached=await idbGet('meta',cacheKey);
    if(!refresh&&Array.isArray(cached?.items)&&Date.now()-new Date(cached.fetchedAt).getTime()<8*60*60*1000){state.tatoebaPool=cached.items;return state.tatoebaPool;}
    const url=new URL(provider.baseUrl||DEFAULT_CONFIG.providers.sentences.baseUrl);
    const params={lang:provider.language||'eng','trans:lang':provider.translationLanguage||'ind','trans:is_direct':'yes','trans:is_unapproved':'no','trans:is_orphan':'no',is_unapproved:'no',is_orphan:'no',word_count:`${provider.minWords||8}-${provider.maxWords||35}`,sort:'random',limit:String(provider.limit||300),showtrans:'matching'};
    Object.entries(params).forEach(([k,v])=>url.searchParams.set(k,v));
    const response=await withTimeout(url.toString(),{headers:{Accept:'application/json'}},provider.timeoutMs||14000);
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(`Tatoeba API HTTP ${response.status}: ${data.message||response.statusText}`);
    if(!Array.isArray(data.data))throw new Error('Respons Tatoeba tidak memiliki daftar data yang valid.');
    const items=data.data.map(mapTatoebaSentence).filter(Boolean).filter(s=>meetsPartsOfSpeechRange(s.partsOfSpeech));
    state.tatoebaPool=items;
    await idbPut('meta',{key:cacheKey,items,fetchedAt:new Date().toISOString(),totalReceived:data.data.length});
    return items;
  }
  async function archiveDaily(items,date){
    for(const s of items){
      if(s.source==='tatoeba'){
        const archiveId=`tatoeba:${s.sourceSentenceId}`,existing=await idbGet('sentences',archiveId);
        const saved={...existing,...s,id:archiveId,date:existing?.date||date,cycle:state.rotationCycle,lastUsedCycle:state.rotationCycle,lastUsedDate:date,createdAt:existing?.createdAt||new Date().toISOString()};
        await idbPut('sentences',saved);
      }else{
        const id=`curated:${date}:${s.id}`;if(await idbGet('sentences',id))continue;
        await idbPut('sentences',{...s,id,bankId:s.id,cycle:state.rotationCycle,date,source:'curated',createdAt:new Date().toISOString()});
      }
    }
    state.sentences=await idbGetAll('sentences');
  }
  async function loadSavedDaily(saved,date){
    if(saved?.items?.length===3){state.daily=saved.items.map(s=>({...s,date}));await archiveDaily(state.daily,date);return true;}
    if(saved?.ids?.length===3){const loaded=saved.ids.map(id=>state.bank.find(s=>s.id===id)).filter(Boolean);if(loaded.length===3){state.daily=loaded.map(s=>({...s,date,source:'curated'}));await archiveDaily(state.daily,date);return true;}}
    return false;
  }
  async function selectDailySetInternal(force=false){
    const date=localDate(),metaKey=`daily:v2:${date}`;
    setSentenceLoading(true,force?'Menyiapkan set kalimat baru…':'Memeriksa materi harian tersimpan…');
    if(!force){
      const saved=await idbGet('meta',metaKey);
      if(await loadSavedDaily(saved,date)){
        const cachedPool=await idbGet('meta',tatoebaPoolCacheKey(date));
        if(Array.isArray(cachedPool?.items))state.tatoebaPool=cachedPool.items;
        const tatoebaCount=state.daily.filter(s=>s.source==='tatoeba').length;
        setStatus(tatoebaCount?`Materi harian dimuat dari penyimpanan lokal · ${tatoebaCount}/3 kalimat berasal dari Tatoeba.`:'Materi harian dimuat dari arsip lokal.',true);
        renderBankCount();renderStats();renderSentences();
        return;
      }
    }
    let remote=[];let remoteError='';
    setSentenceLoading(true,'Mengambil kandidat kalimat dari Tatoeba…');
    try{remote=await fetchTatoebaPool();}catch(error){remoteError=error.message;console.warn('Tatoeba sentence source unavailable:',error);}
    setSentenceLoading(true,'Menyaring kandidat dan memeriksa kemiripan kalimat…');
    let usedRemote=usedTatoebaIds(),usedLocal=usedBankIds(),chosen=[],chosenTexts=[];
    const levels=['easy','intermediate','advanced'];
    const findRemote=level=>shuffle(remote.filter(s=>s.level===level&&!usedRemote.has(String(s.sourceSentenceId))&&!isTooSimilarToHistory(s,chosenTexts)))[0]||null;
    // If the cached random sample has no candidate for a level, request one fresh sample before using local fallback.
    if(!levels.every(level=>findRemote(level))&&!remoteError&&state.config.providers.sentences?.enabled){
      setSentenceLoading(true,'Mencari kandidat tambahan untuk melengkapi tiga tingkat…');
      try{const refreshed=await fetchTatoebaPool(true);const ids=new Set(remote.map(s=>String(s.sourceSentenceId)));remote=[...remote,...refreshed.filter(s=>!ids.has(String(s.sourceSentenceId)))];state.tatoebaPool=remote;await idbPut('meta',{key:tatoebaPoolCacheKey(date),items:remote,fetchedAt:new Date().toISOString(),totalReceived:remote.length});}
      catch(error){remoteError=remoteError||error.message;console.warn('Tatoeba refresh failed:',error);}
    }
    for(const level of levels){
      let candidate=findRemote(level);
      if(!candidate){candidate=chooseCandidate(level,usedLocal,chosenTexts);if(candidate)usedLocal.add(candidate.id);}
      if(candidate){chosen.push(candidate);chosenTexts.push(candidate.text);if(candidate.source==='tatoeba')usedRemote.add(String(candidate.sourceSentenceId));}
    }
    if(chosen.length!==3){
      if(!remoteError)remoteError='Belum ditemukan cukup kandidat Tatoeba yang memenuhi rentang kelas kata 4–7; bank lokal digunakan jika tersedia.';
      throw new Error(remoteError+' Bank lokal juga tidak memiliki cukup kalimat cadangan untuk melengkapi tiga tingkat.');
    }
    setSentenceLoading(true,'Menyimpan set kalimat dan memperbarui arsip…');
    state.daily=chosen.map(s=>({...s,date,createdAt:s.createdAt||new Date().toISOString()}));
    await idbPut('meta',{key:metaKey,items:state.daily.map(s=>({...s})),ids:state.daily.filter(s=>s.source==='curated').map(s=>s.id),updatedAt:new Date().toISOString()});
    await archiveDaily(state.daily,date);
    const remoteCount=chosen.filter(s=>s.source==='tatoeba').length;
    setStatus(remoteCount===3?'3 kalimat diambil dari Tatoeba dan disimpan secara lokal.':remoteCount?`${remoteCount} kalimat dari Tatoeba · sisanya dari bank lokal.`:remoteError?`Tatoeba tidak dapat diakses (${remoteError}); menggunakan bank lokal.`:'Tidak ada kandidat Tatoeba yang memenuhi rentang 4–7 kelas kata; menggunakan bank lokal.',true);
    renderBankCount();renderStats();renderSentences();
  }
  function selectDailySet(force=false,resetCycle=false){
    if(state.sentenceRequestPromise)return state.sentenceRequestPromise;
    state.sentenceRequestPromise=(async()=>{
      setSentenceLoading(true,resetCycle?'Mengulang rotasi kalimat…':force?'Menyiapkan set kalimat baru…':'Memuat materi harian…');
      try{
        if(resetCycle){
          state.rotationCycle+=1;
          await idbPut('meta',{key:'bankCycle',value:state.rotationCycle,updatedAt:new Date().toISOString()});
          const dailyMeta=await idbGet('meta',`daily:${localDate()}`);if(dailyMeta)await idbDelete('meta',dailyMeta.key);
          const pool=await idbGet('meta',tatoebaPoolCacheKey(localDate()));if(pool)await idbDelete('meta',pool.key);
          state.tatoebaPool=[];
        }
        return await selectDailySetInternal(force||resetCycle);
      }finally{
        setSentenceLoading(false);
        state.sentenceRequestPromise=null;
      }
    })();
    return state.sentenceRequestPromise;
  }
  function renderBankCount(){
    const used=usedBankIds(),remaining=['easy','intermediate','advanced'].map(level=>state.bank.filter(s=>s.level===level&&!used.has(s.id)).length);
    const remoteAvailable=state.tatoebaPool.length;
    $('#bankRemaining').textContent=remoteAvailable?`${remoteAvailable} Tatoeba candidates`:`${Math.min(...remaining)} local sets left`;
    $('#rotationInfo').textContent=`Tatoeba: ${remoteAvailable} kandidat tersaring (4–7 parts of speech) dalam cache perangkat ini. Bank lokal cadangan: ${state.bank.length} kalimat · ${remaining[0]} Beginner, ${remaining[1]} Intermediate, ${remaining[2]} Advanced belum digunakan.`;
  }
  function sentenceAttribution(s){if(s.source!=='tatoeba')return '<div class="sentence-source">Curated local sentence bank</div>';const sourceLink=s.sourceUrl||`https://tatoeba.org/en/sentences/show/${encodeURIComponent(s.sourceSentenceId||'')}`;const author=escapeHTML(s.sourceAuthor||'Tatoeba contributor');const license=escapeHTML(s.sourceLicense||'License not supplied');const translationAuthor=escapeHTML(s.translationAuthor||'Contributor not supplied');const translationLicense=escapeHTML(s.translationLicense||'License not supplied');const translationLink=s.translationUrl?` · <a href="${escapeHTML(s.translationUrl)}" target="_blank" rel="noopener noreferrer">translation source</a>`:'';return `<div class="sentence-source">Source: <a href="${escapeHTML(sourceLink)}" target="_blank" rel="noopener noreferrer">Tatoeba #${escapeHTML(s.sourceSentenceId)}</a> · sentence by ${author} · ${license}<br>Indonesian translation by ${translationAuthor} · ${translationLicense}${translationLink}</div>`;}
  function renderLessons(){const grid=$('#lessonGrid');grid.innerHTML=state.daily.map((s,i)=>`<article class="lesson-card ${s.level}"><div class="card-top"><span class="level ${s.level}">${levelLabel(s.level)}</span><span class="topic">${escapeHTML(s.topic||'Daily practice')}</span><span class="level-no">${LEVELS[s.level]?.num||String(i+1).padStart(2,'0')}</span></div><p class="sentence">${renderSentence(s.text,s.text)}</p><div class="translation"><span class="translation-label">Arti kalimat</span>${escapeHTML(s.translation)}</div>${sentenceAttribution(s)}<div class="card-footer"><span>Setiap kata dapat dibuka · ${tokenize(s.text).filter(x=>/^[A-Za-z0-9]/.test(x)).length} words · ${s.posCoverage??detectPartsOfSpeech(s.text).length}/7 categories</span><div class="tiny-actions"><button data-speak="${i}" title="Listen" aria-label="Listen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 10v4h4l5 4V6l-5 4H4z"/><path d="M16 9a5 5 0 0 1 0 6M18.5 6.5a9 9 0 0 1 0 11"/></svg></button><button data-review="${i}" title="Review sentence" aria-label="Review sentence"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21z"/><path d="M4 5.5V21"/></svg></button></div></div></article>`).join('');}
  function renderStats(){$('#statWords').textContent=state.vocabulary.length;$('#statSentences').textContent=state.sentences.length;$('#statDays').textContent=new Set(state.sentences.map(s=>s.date).filter(Boolean)).size;const recent=[...state.vocabulary].sort((a,b)=>(b.lastSeen||'').localeCompare(a.lastSeen||'')).slice(0,4);$('#recentWords').innerHTML=recent.length?recent.map(v=>`<div class="recent-row"><div><div class="recent-word">${escapeHTML(v.word)}</div><div class="meaning">${escapeHTML(v.meaning||'Meaning not available')}</div></div><span class="pos-tag">${escapeHTML(POS_LABELS[v.partOfSpeech]||'Other')}</span></div>`).join(''):'<div class="empty"><strong>Your collection starts here</strong>Klik kata atau frasa di kalimat untuk mulai mengumpulkan kosakata.</div>';}
  function renderVocab(){
    const today=localDate();
    const totalCount=state.vocabulary.length;
    const todayCount=state.vocabulary.filter(v=>localDateOf(v.firstSeen)===today).length;
    const totalEl=$('#vocabTotalCount'),todayEl=$('#vocabTodayCount'),todayNoteEl=$('#vocabTodayNote');
    if(totalEl)totalEl.textContent=String(totalCount);
    if(todayEl)todayEl.textContent=`+${todayCount}`;
    if(todayNoteEl)todayNoteEl.textContent=todayCount?`${todayCount} kosakata baru ditambahkan hari ini`:'Belum ada kosakata baru hari ini';
    const q=$('#vocabSearch').value.trim().toLowerCase(),pos=$('#posFilter').value;
    const list=[...state.vocabulary].filter(v=>(pos==='all'||v.partOfSpeech===pos)&&(String(v.word).toLowerCase().includes(q)||String(v.meaning).toLowerCase().includes(q))).sort((a,b)=>(b.lastSeen||'').localeCompare(a.lastSeen||''));
    $('#vocabCount').textContent=`${list.length} ${list.length===1?'entry':'entries'}${q||pos!=='all'?` (dari ${totalCount} total)`:''}`;
    $('#vocabList').innerHTML=list.length?list.map(v=>{
      const isAddedToday=localDateOf(v.firstSeen)===today;
      return `<article class="vocab-item${isAddedToday?' is-today':''}" data-vocab-key="${escapeHTML(v.key)}"><div class="vocab-line"><span class="vocab-word">${escapeHTML(v.word)}</span><span class="badge-group">${isAddedToday?'<span class="today-badge">Hari ini</span>':''}<span class="pos-tag">${escapeHTML(POS_LABELS[v.partOfSpeech]||'Other')}</span></span></div><div class="meaning">${escapeHTML(v.meaning||'Meaning unavailable')}</div><div class="meta">${(v.synonyms||[]).length} synonyms · ${v.contexts?.length||0} context(s) · Opened ${escapeHTML(shortDate(v.lastSeen))}</div></article>`;
    }).join(''):'<div class="empty"><strong>No vocabulary found</strong>Kata dan frasa yang kamu buka akan tersimpan di sini.</div>';
  }
  function renderSentences(){
    const today=localDate();
    const totalCount=state.sentences.length;
    const todayCount=state.sentences.filter(s=>s.date===today||s.lastUsedDate===today).length;
    const totalEl=$('#sentenceTotalCount'),todayEl=$('#sentenceTodayCount'),todayNoteEl=$('#sentenceTodayNote');
    if(totalEl)totalEl.textContent=String(totalCount);
    if(todayEl)todayEl.textContent=`+${todayCount}`;
    if(todayNoteEl)todayNoteEl.textContent=todayCount?`${todayCount} kalimat dipelajari hari ini`:'Belum ada kalimat baru hari ini';
    const q=$('#sentenceSearch').value.trim().toLowerCase(),level=$('#levelFilter').value;
    const list=[...state.sentences].filter(s=>(level==='all'||s.level===level)&&(`${s.text} ${s.translation} ${s.topic||''}`).toLowerCase().includes(q)).sort((a,b)=>(b.date||'').localeCompare(a.date||'')||(b.createdAt||'').localeCompare(a.createdAt||''));
    $('#sentenceCount').textContent=`${list.length} ${list.length===1?'sentence':'sentences'}${q||level!=='all'?` (dari ${totalCount} total)`:''}`;
    $('#sentenceList').innerHTML=list.length?list.map(s=>{
      const isAddedToday=s.date===today||s.lastUsedDate===today;
      return `<article class="sentence-item${isAddedToday?' is-today':''}" data-sentence-id="${escapeHTML(s.id)}"><div class="vocab-line"><span class="badge-group"><span class="level ${s.level}">${levelLabel(s.level)}</span>${isAddedToday?'<span class="today-badge">Hari ini</span>':''}</span><span class="meta">${escapeHTML(shortDate(s.date))}</span></div><div class="sentence-preview">${escapeHTML(s.text)}</div><div class="sentence-translation">${escapeHTML(s.translation||'Terjemahan belum tersedia.')}</div>${sentenceAttribution(s)}<div class="meta-row"><span>${escapeHTML(s.topic||s.source||'Sentence')}</span><span>Open review →</span></div></article>`;
    }).join(''):'<div class="empty"><strong>No saved sentences yet</strong>Materi harian akan otomatis masuk ke Sentence Collection.</div>';
  }

  const FUNCTION_WORDS={the:['the','other','penentu nomina tertentu; biasanya tidak diterjemahkan secara terpisah'],there:['there','adverb','sana'],a:['a','other','sebuah / seorang'],an:['an','other','sebuah / seorang'],and:['and','conjunction','dan'],but:['but','conjunction','tetapi'],or:['or','conjunction','atau'],although:['although','conjunction','meskipun'],because:['because','conjunction','karena'],while:['while','conjunction','sementara'],if:['if','conjunction','jika'],unless:['unless','conjunction','kecuali jika'],when:['when','conjunction','ketika'],after:['after','preposition','setelah'],before:['before','preposition','sebelum'],as:['as','conjunction','sebagaimana / ketika'],yet:['yet','conjunction','namun'],although:['although','conjunction','meskipun'],to:['to','preposition','ke / untuk'],of:['of','preposition','dari'],in:['in','preposition','di / dalam'],on:['on','preposition','di atas / pada'],at:['at','preposition','di / pada'],for:['for','preposition','untuk'],from:['from','preposition','dari'],with:['with','preposition','dengan'],by:['by','preposition','oleh / di dekat'],under:['under','preposition','di bawah'],over:['over','preposition','di atas'],above:['above','preposition','di atas'],across:['across','preposition','melintasi'],through:['through','preposition','melalui'],behind:['behind','preposition','di belakang'],beside:['beside','preposition','di samping'],near:['near','preposition','dekat'],into:['into','preposition','ke dalam'],toward:['toward','preposition','menuju'],beneath:['beneath','preposition','di bawah'],around:['around','preposition','di sekitar'],along:['along','preposition','di sepanjang'],during:['during','preposition','selama'],our:['our','pronoun','milik kami / kita'],my:['my','pronoun','milik saya'],your:['your','pronoun','milikmu'],his:['his','pronoun','miliknya (laki-laki)'],her:['her','pronoun','dia / miliknya (perempuan)'],their:['their','pronoun','milik mereka'],its:['its','pronoun','miliknya (benda/hewan)'],i:['I','pronoun','saya'],we:['we','pronoun','kami / kita'],you:['you','pronoun','kamu / kalian'],he:['he','pronoun','dia (laki-laki)'],she:['she','pronoun','dia (perempuan)'],they:['they','pronoun','mereka'],it:['it','pronoun','itu'],me:['me','pronoun','saya'],us:['us','pronoun','kami / kita'],him:['him','pronoun','dia (laki-laki)'],them:['them','pronoun','mereka'],this:['this','pronoun','ini'],that:['that','pronoun','itu'],these:['these','pronoun','ini (jamak)'],those:['those','pronoun','itu (jamak)'],are:['be','verb','adalah'],is:['be','verb','adalah'],am:['be','verb','adalah'],was:['be','verb','dulu adalah'],were:['be','verb','dulu adalah'],be:['be','verb','menjadi'],been:['be','verb','telah menjadi'],being:['be','verb','sedang menjadi']};
  const POS_SYNONYM_FALLBACK={happy:['glad','cheerful','pleased'],sad:['unhappy','sorrowful','downcast'],big:['large','huge','enormous'],small:['little','tiny','miniature'],quick:['rapid','swift','fast'],careful:['cautious','attentive','thorough'],beautiful:['lovely','attractive','pretty'],important:['significant','essential','crucial'],difficult:['hard','challenging','complex'],easy:['simple','effortless','straightforward'],brave:['courageous','bold','fearless'],clever:['smart','intelligent','bright'],quiet:['silent','peaceful','calm'],kind:['friendly','generous','considerate'],begin:['start','commence','initiate'],help:['assist','aid','support'],show:['display','reveal','present'],make:['create','produce','build'],find:['discover','locate','detect'],look:['watch','observe','view'],move:['shift','travel','proceed'],say:['state','declare','remark'],walk:['stroll','amble','stride'],repair:['fix','restore','mend'],want:['wish','desire','would like'],carefully:['cautiously','attentively','meticulously'],quickly:['rapidly','swiftly','promptly'],calmly:['peacefully','quietly','composedly']};
  const FALLBACK_SYNONYM_POS={happy:'adjective',sad:'adjective',big:'adjective',small:'adjective',quick:'adjective',careful:'adjective',beautiful:'adjective',important:'adjective',difficult:'adjective',easy:'adjective',brave:'adjective',clever:'adjective',quiet:'adjective',kind:'adjective',begin:'verb',help:'verb',show:'verb',make:'verb',find:'verb',look:'verb',move:'verb',say:'verb',walk:'verb',repair:'verb',want:'verb',carefully:'adverb',quickly:'adverb',calmly:'adverb'};
  function curatedSynonyms(word,pos){const key=norm(word);return FALLBACK_SYNONYM_POS[key]===pos?(POS_SYNONYM_FALLBACK[key]||[]):[];}
  const FALLBACK_GLOSS={there:'sana',learn:'belajar; mempelajari',discuss:'membahas; mendiskusikan',sweep:'menyapu',studying:'sedang belajar',sweeping:'sedang menyapu',the:'penentu nomina; biasanya tidak diterjemahkan secara terpisah',a:'sebuah / seorang',an:'sebuah / seorang',and:'dan',but:'tetapi',or:'atau',because:'karena',although:'meskipun',while:'sementara',if:'jika',to:'ke / untuk',of:'dari',in:'di / dalam',on:'di atas / pada',at:'di / pada',for:'untuk',from:'dari',with:'dengan',by:'oleh',under:'di bawah',over:'di atas',above:'di atas',across:'melintasi',through:'melalui',behind:'di belakang',beside:'di samping',near:'dekat',into:'ke dalam',toward:'menuju',she:'dia (perempuan)',he:'dia (laki-laki)',they:'mereka',we:'kami / kita',you:'kamu / kalian',it:'itu',our:'milik kami / kita',their:'milik mereka'};
  function guessLemma(word){const lower=word.toLowerCase().replace(/[’']/g,'');const irregular={discussed:'discuss',discussing:'discuss',discusses:'discuss',swept:'sweep',swepted:'sweep',went:'go',gone:'go',saw:'see',seen:'see',ran:'run',run:'run',ate:'eat',eaten:'eat',wrote:'write',written:'write',bought:'buy',brought:'bring',thought:'think',taught:'teach',learnt:'learn',made:'make',found:'find',left:'leave',kept:'keep',felt:'feel',held:'hold',told:'tell',built:'build',chose:'choose',chosen:'choose',rose:'rise',risen:'rise',drove:'drive',driven:'drive',took:'take',taken:'take',gave:'give',given:'give',grew:'grow',grown:'grow',knew:'know',known:'know',spoke:'speak',spoken:'speak'};if(irregular[lower])return irregular[lower];if(lower.endsWith('ies')&&lower.length>4)return lower.slice(0,-3)+'y';if(lower.endsWith('ing')&&lower.length>5){let stem=lower.slice(0,-3);if(stem.endsWith(stem.at(-1)?.repeat(2)))stem=stem.slice(0,-1);if(!stem.endsWith('e'))return stem;return stem;}if(lower.endsWith('ied'))return lower.slice(0,-3)+'y';if(lower.endsWith('ed')&&lower.length>4){let stem=lower.slice(0,-2);if(stem.endsWith(stem.at(-1)?.repeat(2)))stem=stem.slice(0,-1);return stem;}if(lower.endsWith('es')&&lower.length>4)return lower.slice(0,-2);if(lower.endsWith('s')&&!lower.endsWith('ss')&&lower.length>3)return lower.slice(0,-1);return lower;}
  function suffixPOS(word){const w=word.toLowerCase();if(w.endsWith('ly'))return 'adverb';if(/(ous|ful|less|able|ible|ive|al|ic|ish|ary|ent|ant)$/.test(w))return 'adjective';if(/(tion|sion|ment|ness|ity|ship|ance|ence|er|or|ist|ism)$/.test(w))return 'noun';return '';}
  const NO_DIRECT_SYNONYM_POS=new Set(['pronoun','preposition','conjunction','phrase']);
  const NO_DIRECT_SYNONYM_WORDS=new Set(['a','an','the','there','am','is','are','was','were','be','been','being','do','does','did','have','has','had','can','could','may','might','must','shall','should','will','would']);
  // Small, reviewed lexical entries cover frequent words when remote translation services are unavailable.
  // Meanings are learner-facing Indonesian glosses; synonyms are restricted to the recorded part of speech.
  const CURATED_LEXICON={
    learn:{lemma:'learn',partOfSpeech:'verb',meaning:'belajar; mempelajari',definitionEn:'To gain knowledge or a skill.',phonetic:'lɜːrn',synonyms:['study'],synonymNote:'Sinonim dekat: study.'},
    teach:{lemma:'teach',partOfSpeech:'verb',meaning:'mengajar',definitionEn:'To give someone knowledge or a skill.',phonetic:'tiːtʃ',synonyms:['instruct','educate','tutor']},
    study:{lemma:'study',partOfSpeech:'verb',meaning:'belajar; mempelajari',definitionEn:'To spend time learning about a subject.',phonetic:'ˈstʌdi',synonyms:['learn','review']},
    discuss:{lemma:'discuss',partOfSpeech:'verb',meaning:'membahas',definitionEn:'To talk about a subject with another person or group.',phonetic:'dɪˈskʌs',synonyms:['talk about','debate'],synonymNote:'Sinonim dekat untuk kata kerja “discuss”.'},
    sweep:{lemma:'sweep',partOfSpeech:'verb',meaning:'menyapu',definitionEn:'To clean a surface by using a broom or brush.',phonetic:'swiːp',synonyms:['brush','broom']},
    want:{lemma:'want',partOfSpeech:'verb',meaning:'ingin; menginginkan',definitionEn:'To feel a desire for something.',phonetic:'wɒnt',synonyms:['wish','desire'],synonymNote:'Sinonim dekat untuk kata kerja “want”.'},
    need:{lemma:'need',partOfSpeech:'verb',meaning:'membutuhkan; memerlukan',definitionEn:'To require something.',phonetic:'niːd',synonyms:['require']},
    like:{lemma:'like',partOfSpeech:'verb',meaning:'menyukai',definitionEn:'To enjoy or find something pleasant.',phonetic:'laɪk',synonyms:['enjoy','appreciate']},
    love:{lemma:'love',partOfSpeech:'verb',meaning:'mencintai; sangat menyukai',definitionEn:'To have a strong feeling of affection.',phonetic:'lʌv',synonyms:['adore','cherish']},
    brother:{lemma:'brother',partOfSpeech:'noun',meaning:'saudara laki-laki',definitionEn:'A male sibling.',phonetic:'ˈbrʌðər',synonyms:[],synonymNote:'Tidak ada sinonim langsung yang alami.'},
    floor:{lemma:'floor',partOfSpeech:'noun',meaning:'lantai',definitionEn:'The lower surface of a room.',phonetic:'flɔːr',synonyms:[]},
    right:{lemma:'right',partOfSpeech:'adjective',meaning:'kanan; benar; tepat; hak',definitionEn:'Has several meanings depending on its grammatical role and context.',phonetic:'raɪt',synonyms:[],meaningOptions:[{partOfSpeech:'noun',meaning:'hak'},{partOfSpeech:'adjective',meaning:'benar; tepat'},{partOfSpeech:'adjective',meaning:'kanan'},{partOfSpeech:'adverb',meaning:'ke kanan'}],synonymNote:'Makna “right” berubah menurut konteks; sinonim tidak ditampilkan tanpa kecocokan makna.'}
  };
  const ING_FORM_GLOSSES={
    study:{progressive:'sedang belajar',gerund:'kegiatan belajar'},
    learn:{progressive:'sedang belajar',gerund:'kegiatan belajar'},
    sweep:{progressive:'sedang menyapu',gerund:'kegiatan menyapu'},
    wash:{progressive:'sedang mencuci',gerund:'kegiatan mencuci'},
    mop:{progressive:'sedang mengepel',gerund:'kegiatan mengepel'},
    discuss:{progressive:'sedang membahas',gerund:'kegiatan membahas'},
    read:{progressive:'sedang membaca',gerund:'kegiatan membaca'},
    write:{progressive:'sedang menulis',gerund:'kegiatan menulis'},
    clean:{progressive:'sedang membersihkan',gerund:'kegiatan membersihkan'},
    make:{progressive:'sedang membuat',gerund:'kegiatan membuat'},
    play:{progressive:'sedang bermain',gerund:'kegiatan bermain'}
  };
  function inferContextPOS(word,context=''){
    const lower=String(word||'').toLowerCase().replace(/[’']/g,'');
    if(!lower)return '';
    const tokens=(String(context).toLowerCase().match(/[a-z]+(?:'[a-z]+)?/g)||[]).map(w=>w.replace(/[’']/g,''));
    const idx=tokens.indexOf(lower);
    const prev=idx>0?tokens[idx-1]:'';
    const next=idx>=0&&idx<tokens.length-1?tokens[idx+1]:'';
    if(new Set(['will','would','can','could','should','shall','must','may','might','do','does','did']).has(prev))return 'verb';
    if(prev==='to'&&!new Set(['the','a','an','my','your','his','her','our','their','this','that']).has(lower)&&next)return 'verb';
    if(lower.endsWith('ing')&&lower.length>4&&!new Set(['thing','bring','king','ring','sing','wing','spring','string','morning','evening','building','feeling','meaning']).has(lower))return 'verb';
    if(lower.endsWith('ed')&&lower.length>4&&!POS_WORDS.adjective.has(lower))return 'verb';
    if(new Set(['am','is','are','was','were','be','been','being','very','quite','so','too','extremely','really','fairly','rather','feel','feels','felt','seem','seems','seemed','become','becomes','became']).has(prev)&&!POS_WORDS.verb.has(lower))return 'adjective';
    if(new Set(['the','a','an','my','your','his','her','its','our','their','this','that','these','those','some','any','each','every','no']).has(prev)&&(!next||POS_WORDS.preposition.has(next)||POS_WORDS.conjunction.has(next)||POS_WORDS.verb.has(next)))return 'noun';
    const byMorph=suffixPOS(lower);
    if(byMorph)return byMorph;
    for(const pos of ['pronoun','preposition','conjunction','adverb','adjective','verb'])if(POS_WORDS[pos]?.has(lower))return pos;
    return '';
  }
  function localHint(word,context=''){
    const lower=word.toLowerCase().replace(/[’']/g,'');
    const lemma=guessLemma(lower);
    if(lower==='right'){
      const c=String(context||'').toLowerCase();
      let sense=null;
      if(/\b(?:the\s+)?right\s+to\b/.test(c))sense={partOfSpeech:'noun',meaning:'hak',synonyms:['entitlement','privilege','claim']};
      else if(/\bright\s+(?:hand|side)\b|\b(?:left|right)\s+and\s+right\b/.test(c))sense={partOfSpeech:'adjective',meaning:'kanan',synonyms:[]};
      else if(/\b(?:right|correct)\s+(?:answer|choice|decision|response|method|solution|person|way)\b|\b(?:is|was|seems|sounds|looks)\s+right\b/.test(c))sense={partOfSpeech:'adjective',meaning:'benar; tepat',synonyms:['correct','accurate','proper']};
      else if(/\b(?:turn|go|move|keep|stay)\s+(?:to\s+the\s+)?right\b/.test(c))sense={partOfSpeech:'adverb',meaning:'ke kanan',synonyms:[]};
      const alternatives=CURATED_LEXICON.right.meaningOptions;
      return {...CURATED_LEXICON.right,...(sense||{}),lemma:'right',meaning:sense?.meaning||CURATED_LEXICON.right.meaning,partOfSpeech:sense?.partOfSpeech||'adjective',synonyms:sense?.synonyms||[],meaningOptions:alternatives.filter(x=>x.meaning!==sense?.meaning),synonymNote:sense?.synonyms?.length?'Sinonim untuk makna kata ini dalam konteks tersebut.':'Makna “right” bergantung pada konteks; tidak ada sinonim langsung yang dipastikan untuk penggunaan ini.'};
    }
    const lexical=CURATED_LEXICON[lower]||CURATED_LEXICON[lemma];
    if(lexical){
      const hint={...lexical,lemma};
      if(lower.endsWith('ing')){
        const escaped=lower.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
        const progressive=new RegExp('\\b(?:am|is|are|was|were|be|been|being)\\s+'+escaped+'\\b','i').test(context);
        const wordIndex=context.toLowerCase().indexOf(lower);const beforeWord=context.slice(0,Math.max(0,wordIndex));const atSentenceStart=new RegExp('^\\s*'+escaped+'\\b','i').test(context);const gerund=/(?:\b(?:discuss|enjoy|avoid|consider|finish|keep|practice|practise|start|stop|like|love)\s+|\b(?:about|after|before|by|for|in|of|without)\s+)$/i.test(beforeWord)||atSentenceStart;
        const forms=ING_FORM_GLOSSES[lemma];
        if(forms)hint.meaning=progressive?forms.progressive:forms.gerund;
        hint.partOfSpeech=progressive?'verb':gerund?'noun':'verb';
        if(gerund){const gerundSpelling=({write:'writing',make:'making',use:'using',take:'taking',give:'giving',drive:'driving',come:'coming',move:'moving'})[lemma]||lemma.replace(/e$/,'')+'ing';hint.definitionEn='The activity of '+gerundSpelling+'.';hint.synonyms=lemma==='study'?['learning']:[];hint.synonymNote=hint.synonyms.length?'Padanan nomina yang dekat: learning.':'Sinonim nomina yang tepat belum tersedia.';}
        hint.formNote=gerund?'Bentuk -ing (gerund).':'Bentuk -ing (present participle).';
      }else if(['learned','learnt'].includes(lower)){
        const passive=/(?:am|is|are|was|were|be|been|being)\s+(?:\S+\s+)*learn(?:ed|t)\b/i.test(context);
        hint.meaning=passive?'dipelajari':'telah belajar';
        hint.formNote='Bentuk lampau / past participle dari learn.';
      }else if(lower!==lemma){
        hint.formNote=lower.endsWith('ed')?'Bentuk lampau / past participle.':'Bentuk kata kerja terinfleksi.';
      }
      return hint;
    }
    if(FUNCTION_WORDS[lower])return {lemma:FUNCTION_WORDS[lower][0],partOfSpeech:FUNCTION_WORDS[lower][1],meaning:FUNCTION_WORDS[lower][2]};
    return {lemma,partOfSpeech:inferContextPOS(lower,context),meaning:FALLBACK_GLOSS[lower]||''};
  }
  function createPhraseEntry(surface,context=''){
    const normalized=phraseNorm(surface),parts=normalized.split(' ');let type='Expression phrase',meaning='',synonyms=[],synonymNote='Tidak ada sinonim langsung yang sudah diverifikasi untuk frasa ini.',components=[];
    const component=(word,meaning,partOfSpeech='other')=>({word,meaning,partOfSpeech});
    const exact=PHRASE_EXACT_TRANSLATIONS[normalized];
    if(exact){
      return {word:surface,lemma:normalized,partOfSpeech:'phrase',phraseType:exact.phraseType,meaning:exact.meaning,synonyms:exact.synonyms||[],synonymNote:exact.synonymNote||'Tidak ada sinonim langsung yang sudah diverifikasi untuk frasa ini.',components:[],isPhrase:true,definitionEn:'',phonetic:'',audio:'',context,source:'Curated phrase translation',apiEnriched:true,enrichmentVersion:ENRICHMENT_VERSION};
    }
    const possessiveMatch=normalized.match(/^(?:(my|your|his|her|our|their|the) )?([a-z]+)'s (brother|sister|mother|father|son|daughter|uncle|aunt|cousin|grandfather|grandmother)$/);
    if(possessiveMatch){
      const [,prefix='',owner,kinship]=possessiveMatch;
      const ownerGloss=POSSESSOR_GLOSSES[owner]||owner;
      const suffix={my:'saya',your:'kamu',his:'dia',her:'dia',our:'kami',their:'mereka',the:'itu','':' ' }[prefix]||'';
      const ownerPhrase=`${ownerGloss}${suffix?` ${suffix}`:''}`;
      return {word:surface,lemma:normalized,partOfSpeech:'phrase',phraseType:'Possessive noun phrase',meaning:`${KINSHIP_GLOSSES[kinship]} ${ownerPhrase}`.trim(),synonyms:[],synonymNote:'Tidak ada sinonim langsung yang alami untuk hubungan kekerabatan ini.',components:[],isPhrase:true,definitionEn:'',phonetic:'',audio:'',context,source:'Curated kinship phrase glossary',apiEnriched:true,enrichmentVersion:ENRICHMENT_VERSION};
    }
    if(/^there (?:is|are|was|were)$/.test(normalized)){
      const be=parts[1],past=['was','were'].includes(be);type='Existential construction';meaning=past?'dulu ada':'ada';
      components=[];
    }else if(normalized==='would like to'){
      type='Polite verb phrase';meaning='ingin';synonyms=['want to','wish to'];
      components=[];
    }else if(/^(?:need|needs|needed) to$/.test(normalized)||/^(?:have|has|had) to$/.test(normalized)||/^(?:learn|learns|learned|learnt|learning|want|wants|wanted|wanting|try|tries|tried|trying|plan|plans|planned|planning) to$/.test(normalized)){
      const first=parts[0],group=Object.entries(PHRASE_VERB_FORMS).find(([,v])=>v.forms.includes(first));const kind=group?.[0]||'want',rule=PHRASE_VERB_FORMS[kind];type=rule?.type||'Verb phrase · infinitive construction';meaning=rule?.meaning||'melakukan atau bermaksud melakukan tindakan berikutnya';synonyms=rule?.synonyms||[];
      const base=kind==='have'?'have':kind;const componentMeaning=kind==='need'?'perlu; membutuhkan':kind==='have'?'memiliki; dalam konstruksi ini menyatakan keharusan':kind==='learn'?'belajar; memperoleh pengetahuan atau keterampilan':kind==='want'?'ingin; menghendaki':kind==='try'?'mencoba; berusaha': 'merencanakan';
      components=[];
      if(kind==='have')synonymNote='“Have to” menyatakan kewajiban atau keharusan; maknanya bukan “memiliki” dalam konstruksi ini.';
    }else if(/^(?:am|is|are|was|were) used to$/.test(normalized)){
      const nextWord=(String(context).toLowerCase().match(new RegExp(normalized.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\s+([a-z]+)'))||[])[1]||'';
      const accustomed=/ing$/.test(nextWord)||COMMON_NOUN_GLOSSES[nextWord]||['it','this','that','them','him','her','me','you'].includes(nextWord);
      type=accustomed?'Adjective phrase · familiarity':'Passive verb phrase · purpose';meaning=accustomed?'terbiasa dengan':'digunakan untuk';
      components=[];
    }else if(normalized==='used to'){
      type='Habitual verb phrase';meaning='dulu biasa';
      components=[];
    }else if(/^(?:am|is|are|was|were) able to$/.test(normalized)){
      type='Ability phrase';meaning='mampu; dapat';
      components=[];
    }else if(PHRASE_FIXED[normalized]){
      const rule=PHRASE_FIXED[normalized];type=rule.type;meaning=rule.meaning;components=rule.components.map(([word,gloss])=>component(word,gloss));
      const phraseSynonyms={'because of':['due to','owing to'],'instead of':['rather than'],'look after':['care for','take care of'],'look for':['search for'],'find out':['discover'],'give up':['quit'],'as well as':['in addition to'],'even though':['although'],'for example':['for instance'],'for instance':['for example'],'in order to':['so as to'],'as soon as':['immediately after'],'in addition to':['besides'],'in charge of':['responsible for'],'take part in':['participate in'],'on the other hand':['conversely']};synonyms=phraseSynonyms[normalized]||[];
    }else return null;
    return {word:surface,lemma:normalized,partOfSpeech:'phrase',phraseType:type,meaning,synonyms,synonymNote:synonyms.length?'Sinonim frasa yang setara.':synonymNote,components:[],isPhrase:true,definitionEn:'',phonetic:'',audio:'',context,source:'Curated context-aware phrase glossary',apiEnriched:true,enrichmentVersion:ENRICHMENT_VERSION};
  }
  function normalizeDictPOS(pos){
    const p=String(pos||'').toLowerCase().trim();
    if(p.includes('noun'))return 'noun';
    if(p.includes('verb'))return 'verb';
    if(p.includes('adjective'))return 'adjective';
    if(p.includes('adverb'))return 'adverb';
    if(p.includes('preposition'))return 'preposition';
    if(p.includes('pronoun'))return 'pronoun';
    if(p.includes('conjunction'))return 'conjunction';
    return 'other';
  }
  const bilingualCache=new Map();
  async function fetchBilingualDictionary(text){
    const p=state.config.providers.translation;
    if(!p?.enabled||!text)return {translated:'',dictEntries:[]};
    const cacheKey=String(text).trim().toLowerCase();
    if(bilingualCache.has(cacheKey))return bilingualCache.get(cacheKey);
    try{
      const url=new URL(p.baseUrl||DEFAULT_CONFIG.providers.translation.baseUrl);
      url.searchParams.set('client','gtx');
      url.searchParams.set('sl',p.source||'en');
      url.searchParams.set('tl',p.target||'id');
      url.searchParams.append('dt','t');
      url.searchParams.append('dt','bd');
      url.searchParams.set('q',String(text).slice(0,450));
      const r=await withTimeout(url.toString(),{},p.timeoutMs||8000);
      if(!r.ok)return {translated:'',dictEntries:[]};
      const data=await r.json();
      const rawTranslated=Array.isArray(data?.[0])?data[0].map(seg=>seg?.[0]||'').join('').trim():'';
      const translated=rawTranslated&&norm(rawTranslated)!==norm(text)?rawTranslated:'';
      const dictEntries=Array.isArray(data?.[1])?data[1].map(entry=>{
        const pos=normalizeDictPOS(entry?.[0]);
        const terms=(Array.isArray(entry?.[1])?entry[1]:[]).map(x=>String(x||'').trim()).filter(Boolean);
        const reverseSynonyms=[];
        for(const detail of Array.isArray(entry?.[2])?entry[2].slice(0,3):[]){
          for(const syn of Array.isArray(detail?.[1])?detail[1]:[]){
            const s=String(syn||'').trim();
            if(s&&norm(s)!==norm(text)&&!reverseSynonyms.some(x=>norm(x)===norm(s)))reverseSynonyms.push(s);
          }
        }
        return {pos,terms,meaning:terms.slice(0,3).join('; '),reverseSynonyms:reverseSynonyms.slice(0,8)};
      }).filter(x=>x.terms.length):[];
      const result={translated,dictEntries};
      bilingualCache.set(cacheKey,result);
      return result;
    }catch{return {translated:'',dictEntries:[]};}
  }
  async function enrichPhrase(surface,context){
    const entry=createPhraseEntry(surface,context);if(entry)return entry;
    const matchedPhrase=findSentencePhrases(context).find(p=>phraseNorm(p.text)===phraseNorm(surface));
    const phraseType=matchedPhrase?.phraseType||'Multi-word expression';
    const [bilingual,headDict]=await Promise.all([
      fetchBilingualDictionary(surface),
      (matchedPhrase?.kind==='noun-phrase'||matchedPhrase?.kind==='to-infinitive')?fetchDictionary(surface.split(/\s+/).at(-1)||'',guessLemma(surface.split(/\s+/).at(-1)||'')):Promise.resolve(null)
    ]);
    const meaning=bilingual.translated||bilingual.dictEntries?.[0]?.meaning||'';
    const headMeaning=headDict?bestDictionaryMeaning(headDict,matchedPhrase?.kind==='to-infinitive'?'verb':'noun'):{definition:'',synonyms:[]};
    const synonyms=(bilingual.dictEntries?.[0]?.reverseSynonyms||headMeaning.synonyms||[]).filter(x=>norm(x)!==norm(surface)).slice(0,6);
    return {word:surface,lemma:phraseNorm(surface),partOfSpeech:'phrase',phraseType,meaning:meaning||'Terjemahan belum tersedia.',synonyms,synonymNote:synonyms.length?'Padanan atau sinonim frasa dari kamus.':'Tidak ada sinonim langsung yang sudah diverifikasi untuk frasa ini.',components:[],isPhrase:true,definitionEn:headMeaning.definition||'',context,source:meaning?'Google Dictionary & Translate':'Local phrase fallback',apiEnriched:!!meaning,enrichmentVersion:ENRICHMENT_VERSION};
  }
  async function fetchDictionary(word,lemma=''){const p=state.config.providers.dictionary;if(!p?.enabled)return null;const candidates=[lemma,word,guessLemma(word)].filter((x,i,a)=>x&&a.indexOf(x)===i);for(const candidate of candidates){try{const r=await withTimeout(p.baseUrl+encodeURIComponent(candidate),{},p.timeoutMs||8000);if(!r.ok)continue;const data=await r.json();if(Array.isArray(data)&&data.length)return data[0];}catch{} }return null;}
  function datamuseTagForPOS(pos){return ({noun:'n',verb:'v',adjective:'adj',adverb:'adv'})[pos]||'';}
  async function fetchDatamuse(word,pos){const p=state.config.providers.synonyms,tag=datamuseTagForPOS(pos);if(!p?.enabled||!tag||NO_DIRECT_SYNONYM_POS.has(pos)||NO_DIRECT_SYNONYM_WORDS.has(norm(word)))return [];try{const url=new URL(p.baseUrl);url.searchParams.set('rel_syn',guessLemma(word));url.searchParams.set('md','dp');url.searchParams.set('max','12');const r=await withTimeout(url.toString(),{},p.timeoutMs||7000);if(!r.ok)return [];const data=await r.json();return Array.isArray(data)?data.filter(item=>Array.isArray(item.tags)&&item.tags.includes(tag)):[];}catch{return [];}}
  async function translateText(text,preferredPos=''){const {translated,dictEntries}=await fetchBilingualDictionary(text);if(preferredPos){const hit=dictEntries.find(d=>d.pos===preferredPos);if(hit?.meaning)return hit.meaning;}return translated||dictEntries?.[0]?.meaning||'';}
  function bestDictionaryMeaning(entry,hint){const meanings=entry?.meanings||[];if(!meanings.length)return {pos:'',definition:'',synonyms:[]};const selected=(hint&&meanings.find(m=>m.partOfSpeech===hint))||meanings[0];const defs=selected.definitions||[];const first=defs.find(d=>d.definition)||{};const synonyms=[...(selected.synonyms||[]),...(first.synonyms||[])];return {pos:selected.partOfSpeech||'',definition:first.definition||'',synonyms};}
  async function enrichWord(surface,context){const clean=String(surface).replace(/^[^A-Za-z]+|[^A-Za-z]+$/g,'');const hint=localHint(clean,context);const lower=norm(clean);const hintLemma=hint.lemma||guessLemma(clean);if(hint.meaning&&hint.partOfSpeech){const blocked=NO_DIRECT_SYNONYM_WORDS.has(lower)||NO_DIRECT_SYNONYM_WORDS.has(hintLemma)||NO_DIRECT_SYNONYM_POS.has(hint.partOfSpeech);const curated=hint.synonyms||curatedSynonyms(hintLemma,hint.partOfSpeech);const synonyms=blocked?[]:curated.filter(Boolean);const functionNote=hint.synonymNote||(blocked?(hint.partOfSpeech==='verb'?'Kata kerja bantu ini tidak memiliki sinonim langsung yang alami; padanannya bergantung pada konteks.':'Kata fungsi biasanya tidak memiliki sinonim langsung yang dapat saling menggantikan dalam kalimat.'):synonyms.length?'Sinonim dipilih berdasarkan jenis kata.':'Sinonim yang sesuai konteks belum ditemukan.');return {word:clean,lemma:hintLemma,meaning:hint.meaning,meaningOptions:hint.meaningOptions||[],partOfSpeech:hint.partOfSpeech,synonyms,synonymNote:functionNote,definitionEn:hint.definitionEn||'Makna dan jenis kata ditentukan menggunakan glosarium lokal.',phonetic:hint.phonetic||'',audio:'',context,source:'Curated local vocabulary',apiEnriched:true,enrichmentVersion:ENRICHMENT_VERSION,formNote:hint.formNote||''};}
    const [dict,bilingual]=await Promise.all([fetchDictionary(clean,hint.lemma),fetchBilingualDictionary(clean)]);const contextPos=hint.partOfSpeech||'';const meaningData=bestDictionaryMeaning(dict,contextPos);const matchedDict=contextPos?bilingual.dictEntries.find(d=>d.pos===contextPos):null;const pos=contextPos||meaningData.pos||bilingual.dictEntries?.[0]?.pos||'other';const finalDict=matchedDict||bilingual.dictEntries.find(d=>d.pos===pos)||bilingual.dictEntries?.[0]||null;const datamuse=await fetchDatamuse(hint.lemma||clean,pos);const definition=meaningData.definition||'';const dictSynonyms=finalDict?.reverseSynonyms||[];const synonyms=[...new Set([...dictSynonyms,...datamuse.map(x=>x.word||''),...(meaningData.synonyms||[])].map(x=>String(x).trim()).filter(x=>x&&norm(x)!==norm(clean)&&norm(x)!==norm(hintLemma)))].slice(0,8);const lemma=hint.lemma||dict?.word||guessLemma(clean);const meaning=hint.meaning||finalDict?.meaning||bilingual.translated||FALLBACK_GLOSS[lower]||'Terjemahan belum tersedia.';const meaningOptions=(bilingual.dictEntries||[]).filter(d=>d.meaning&&d.meaning!==meaning).map(d=>({partOfSpeech:d.pos,meaning:d.meaning}));const phonetic=dict?.phonetic||dict?.phonetics?.find(x=>x.text)?.text||'';const audio=dict?.phonetics?.find(x=>x.audio)?.audio||'';const safeSynonyms=NO_DIRECT_SYNONYM_POS.has(pos)||NO_DIRECT_SYNONYM_WORDS.has(lower)?[]:(synonyms.length?synonyms:curatedSynonyms(lemma,pos));return {word:clean,lemma,meaning,meaningOptions:hint.meaningOptions?.length?hint.meaningOptions:meaningOptions,partOfSpeech:pos,synonyms:safeSynonyms,synonymNote:safeSynonyms.length?'Sinonim disaring berdasarkan jenis kata.':NO_DIRECT_SYNONYM_POS.has(pos)?'Kata fungsi ini tidak memiliki sinonim langsung yang alami.':'Sinonim yang sesuai konteks belum ditemukan.',definitionEn:definition,phonetic,audio,context,source:[dict?'Free Dictionary API':'',finalDict||bilingual.translated?'Google Dictionary':'',datamuse.length?'Datamuse (POS-filtered)':''].filter(Boolean).join(' · ')||'Local fallback',apiEnriched:!!(dict||datamuse.length||finalDict||bilingual.translated),enrichmentVersion:ENRICHMENT_VERSION,formNote:hint.formNote||''};}
  async function collectWord(entry,context,existingMatch=null){const surfaceKey=entry.isPhrase?`phrase:${phraseNorm(entry.word)}`:['are','is','am','was','were','be','been','being'].includes(norm(entry.word))?norm(entry.word):norm(entry.lemma||entry.word);const key=`${surfaceKey}|${entry.partOfSpeech||'other'}`,now=new Date().toISOString();let item=state.vocabulary.find(v=>v.key===key)||existingMatch||null;if(item&&item.key!==key){await idbDelete('vocabulary',item.key);state.vocabulary=state.vocabulary.filter(v=>v.key!==item.key);}if(item){const previous={...item};item={...previous,...entry,key,contexts:[...(previous.contexts||[])],firstSeen:previous.firstSeen||now,lastSeen:now,seenCount:(previous.seenCount||0)+1,mastered:previous.mastered||false};item.synonyms=[...new Set(entry.synonyms||[])].slice(0,10);if(context&&!item.contexts.some(x=>x.text===context))item.contexts.push({text:context,date:localDate()});const index=state.vocabulary.findIndex(v=>v.key===previous.key);if(index>=0)state.vocabulary[index]=item;else state.vocabulary.push(item);}else{item={...entry,key,contexts:context?[{text:context,date:localDate()}]:[],firstSeen:now,lastSeen:now,seenCount:1,mastered:false};state.vocabulary.push(item);}await idbPut('vocabulary',item);renderStats();return item;}
  async function migrateLegacyBeVocabulary(){const matches=state.vocabulary.filter(v=>norm(v.word)==='are'||norm(v.lemma)==='are');if(!matches.length)return;const canonical=matches.find(v=>v.key==='are|verb')||matches[0];const now=new Date().toISOString();const contexts=[];for(const v of matches)for(const c of v.contexts||[])if(c?.text&&!contexts.some(x=>x.text===c.text))contexts.push(c);const item={...canonical,word:'are',key:'are|verb',lemma:'be',partOfSpeech:'verb',meaning:FUNCTION_WORDS.are[2],definitionEn:'“Are” is the present-tense form of the linking and auxiliary verb “be”. Its Indonesian equivalent depends on the sentence and may not need a separate word.',synonyms:[],synonymNote:'“Are” is a form of “be” and has no natural, directly interchangeable synonym. The Indonesian meaning depends on context.',source:'Context-aware grammar glossary',apiEnriched:true,enrichmentVersion:ENRICHMENT_VERSION,contexts,firstSeen:matches.map(v=>v.firstSeen).filter(Boolean).sort()[0]||now,lastSeen:matches.map(v=>v.lastSeen).filter(Boolean).sort().at(-1)||now,seenCount:matches.reduce((n,v)=>n+(v.seenCount||1),0),mastered:matches.some(v=>v.mastered)};for(const v of matches)if(v.key!=='are|verb')await idbDelete('vocabulary',v.key);state.vocabulary=state.vocabulary.filter(v=>!matches.includes(v));state.vocabulary.push(item);await idbPut('vocabulary',item);}
  async function migrateReviewedVocabularyCards(){
    for(let i=0;i<state.vocabulary.length;i++){
      const old=state.vocabulary[i];
      if((old.enrichmentVersion||0)>=ENRICHMENT_VERSION)continue;
      const context=old.contexts?.at(-1)?.text||'';
      let fresh=null;
      if(old.isPhrase||/\s/.test(old.word||''))fresh=createPhraseEntry(old.word,context);
      else{
        const hint=localHint(old.word,context),key=norm(old.word),lemma=hint.lemma||guessLemma(key);
        if(hint.meaning&&(CURATED_LEXICON[key]||CURATED_LEXICON[lemma]||FUNCTION_WORDS[key]))fresh={...hint,word:old.word,lemma,partOfSpeech:hint.partOfSpeech,meaning:hint.meaning,synonyms:hint.synonyms||[],synonymNote:hint.synonymNote||'Sinonim sesuai jenis kata belum tersedia.',definitionEn:hint.definitionEn||'',source:'Curated local vocabulary',apiEnriched:true,enrichmentVersion:ENRICHMENT_VERSION,formNote:hint.formNote||''};
      }
      if(!fresh?.meaning)continue;
      const updated={...old,...fresh,key:old.key,word:old.word,contexts:old.contexts||[],firstSeen:old.firstSeen,lastSeen:old.lastSeen,seenCount:old.seenCount||1,mastered:!!old.mastered,enrichmentVersion:ENRICHMENT_VERSION};
      updated.synonyms=[...(fresh.synonyms||[])];
      state.vocabulary[i]=updated;
      await idbPut('vocabulary',updated);
    }
  }

  async function migrateStandaloneArticleCards(){
    const articles=new Set(['the','a','an']);
    const oldCards=state.vocabulary.filter(v=>!v.isPhrase&&articles.has(norm(v.word)));
    for(const old of oldCards){
      const remaining=[];
      for(const contextItem of old.contexts||[]){
        const context=contextItem?.text||'';
        const spans=findSentencePhrases(context).filter(p=>phraseNorm(p.text).startsWith(`${norm(old.word)} `));
        let migrated=0;
        for(const phrase of spans){
          const entry=createPhraseEntry(phrase.text,context);
          if(!entry)continue;
          const key=`phrase:${phraseNorm(phrase.text)}|phrase`;
          let saved=state.vocabulary.find(v=>v.key===key);
          if(saved){
            if(!saved.contexts?.some(c=>c.text===context))saved.contexts=[...(saved.contexts||[]),contextItem];
            saved.lastSeen=old.lastSeen||saved.lastSeen;saved.seenCount=(saved.seenCount||1)+(old.seenCount||1);saved.mastered=saved.mastered||!!old.mastered;
          }else{
            saved={...entry,key,contexts:[contextItem],firstSeen:old.firstSeen,lastSeen:old.lastSeen,seenCount:old.seenCount||1,mastered:!!old.mastered,enrichmentVersion:ENRICHMENT_VERSION};
            state.vocabulary.push(saved);
          }
          await idbPut('vocabulary',saved);migrated++;
        }
        if(!migrated)remaining.push(contextItem);
      }
      if(remaining.length){
        old.contexts=remaining;old.meaning='Penentu nomina tertentu; biasanya tidak diterjemahkan secara terpisah.';old.partOfSpeech='other';old.synonyms=[];old.synonymNote='Artikel tidak memiliki sinonim langsung.';old.enrichmentVersion=ENRICHMENT_VERSION;await idbPut('vocabulary',old);
      }else{
        await idbDelete('vocabulary',old.key);state.vocabulary=state.vocabulary.filter(v=>v.key!==old.key);
      }
    }
  }

  async function recordSentenceWordActivity(isNewVocab){
    const today=localDate(),key=`activity:${today}`;
    const current=(await idbGet('meta',key))||{key,date:today,sentenceWordClicks:0,vocabAdded:0};
    current.sentenceWordClicks=(current.sentenceWordClicks||0)+1;
    if(isNewVocab)current.vocabAdded=(current.vocabAdded||0)+1;
    current.updatedAt=new Date().toISOString();
    await idbPut('meta',current);
  }
  async function openWord(surface,context,fromSentence=false){let clean=String(surface).trim();let isPhrase=/\s/.test(clean);if(!isPhrase&&context){const related=findSentencePhrases(context).filter(p=>(p.text.match(/[A-Za-z]+(?:[’'][A-Za-z]+)?/g)||[]).some(part=>norm(part)===norm(clean))).sort((a,b)=>b.text.length-a.text.length)[0];if(related){clean=related.text;isPhrase=true;}}state.selectedWord={word:clean,context};$('#wordTitle').textContent=clean;$('#wordPOS').textContent='Mencari jenis kata…';$('#wordPhonetic').textContent='';$('#wordMeaning').textContent='Mengambil arti sesuai konteks kalimat…';$('#wordDefinitionEn').textContent='';$('#wordBreakdownWrap')?.classList.add('hidden');$('#wordBreakdown')&&($('#wordBreakdown').innerHTML='');$('#wordSynonyms').innerHTML='<span class="meaning">Memuat sinonim yang sesuai jenis kata…</span>';$('#wordContext').textContent=context||'';$('#wordSource').textContent='Memeriksa makna berdasarkan konteks…';showOverlay('wordOverlay');const existing=state.vocabulary.find(v=>isPhrase?(v.isPhrase&&phraseNorm(v.word)===phraseNorm(clean)):(!v.isPhrase&&(norm(v.word)===norm(clean)||norm(v.lemma)===norm(clean))));const isNewVocab=!existing;let entry;if(existing?.enrichmentVersion>=ENRICHMENT_VERSION){entry={...existing,word:clean,context};const item=await collectWord(entry,context,existing);if(fromSentence)await recordSentenceWordActivity(false);if(isPhrase){const legacy=state.vocabulary.find(v=>!v.isPhrase&&norm(v.word)===norm(surface)&&v.key!==item.key);if(legacy){const remaining=(legacy.contexts||[]).filter(c=>c.text!==context);if(!remaining.length){await idbDelete('vocabulary',legacy.key);state.vocabulary=state.vocabulary.filter(v=>v.key!==legacy.key);}else{legacy.contexts=remaining;await idbPut('vocabulary',legacy);}}}renderVocab();renderWordCard(item,context);return;}try{entry=isPhrase?await enrichPhrase(clean,context):await enrichWord(clean,context);}catch{const hint=localHint(clean,context),lower=norm(clean);entry={...hint,word:clean,lemma:hint.lemma||guessLemma(clean),meaning:hint.meaning||FALLBACK_GLOSS[lower]||'Arti belum tersedia.',synonyms:hint.synonyms||curatedSynonyms(hint.lemma||lower,hint.partOfSpeech||'other'),synonymNote:hint.synonymNote||(NO_DIRECT_SYNONYM_WORDS.has(lower)?'Kata ini tidak memiliki sinonim langsung yang alami.':'Sinonim sesuai konteks belum tersedia.'),partOfSpeech:hint.partOfSpeech||'other',definitionEn:hint.definitionEn||'',phonetic:hint.phonetic||'',context,source:'Local fallback',enrichmentVersion:ENRICHMENT_VERSION};}if(!entry.meaning||entry.meaning.startsWith('Arti belum'))entry.meaning=FALLBACK_GLOSS[norm(clean)]||entry.meaning||'Arti belum tersedia.';const item=await collectWord(entry,context,existing);if(fromSentence)await recordSentenceWordActivity(isNewVocab);if(isPhrase){const legacy=state.vocabulary.find(v=>!v.isPhrase&&norm(v.word)===norm(surface)&&v.key!==item.key);if(legacy){const remaining=(legacy.contexts||[]).filter(c=>c.text!==context);if(!remaining.length){await idbDelete('vocabulary',legacy.key);state.vocabulary=state.vocabulary.filter(v=>v.key!==legacy.key);}else{legacy.contexts=remaining;await idbPut('vocabulary',legacy);}}}renderVocab();renderWordCard(item,context);}
  function renderWordCard(entry,context){
    state.selectedWord={...entry,context};
    $('#wordTitle').textContent=entry.word;
    $('#wordPOS').textContent=entry.isPhrase?(entry.phraseType||'Phrase'):POS_LABELS[entry.partOfSpeech]||'Other';
    $('#wordPhonetic').textContent=[entry.phonetic?`/${entry.phonetic}/`:'',entry.formNote||(entry.lemma&&norm(entry.lemma)!==norm(entry.word)?`Base form: ${entry.lemma}`:'')].filter(Boolean).join(' · ');
    $('#wordMeaning').textContent=entry.meaning||'Arti belum tersedia.';
    const alternatives=$('#wordMeaningAlternatives');
    if(alternatives){
      const options=(entry.meaningOptions||entry.meanings||[]).filter(x=>x&&x.meaning&&x.meaning!==entry.meaning);
      alternatives.classList.toggle('hidden',!options.length);
      alternatives.innerHTML=options.length?`<div class="meaning-alternatives-title">Makna lain menurut penggunaan</div>${options.map(x=>`<div class="meaning-alternative"><span>${escapeHTML(POS_LABELS[x.partOfSpeech]||x.partOfSpeech||'Makna')}</span><strong>${escapeHTML(x.meaning)}</strong></div>`).join('')}`:'';
    }
    $('#wordDefinitionEn').textContent=entry.definitionEn?`English definition: ${entry.definitionEn}`:'';
    const breakdown=$('#wordBreakdownWrap'),breakdownList=$('#wordBreakdown');
    if(breakdown&&breakdownList){breakdown.classList.toggle('hidden',!entry.isPhrase||!(entry.components||[]).length);breakdownList.innerHTML=(entry.components||[]).map(part=>`<div class="phrase-part"><strong>${escapeHTML(part.word)}</strong><span>${escapeHTML(part.meaning)}</span></div>`).join('');}
    $('#wordSynonyms').innerHTML=(entry.synonyms||[]).length?entry.synonyms.map(x=>`<span class="chip">${escapeHTML(x)}</span>`).join(''):`<span class="meaning">${escapeHTML(entry.synonymNote||'Sinonim yang sesuai konteks belum ditemukan.')}</span>`;
    $('#wordContext').textContent=context||'No sentence context';
    $('#wordSource').textContent=`Saved to Vocabulary Collection · Sources: ${entry.source||'local fallback'}`;
  }
  function showSentence(s){state.selectedSentence=s;$('#sentenceModalLevel').textContent=`${levelLabel(s.level)} · ${shortDate(s.date)}`;$('#sentenceModalTitle').textContent=s.topic||'Sentence review';$('#sentenceModalText').innerHTML=renderSentence(s.text,s.text);$('#sentenceModalTranslation').textContent=s.translation||'Terjemahan belum tersedia.';$('#sentenceModalSource').innerHTML=sentenceAttribution(s);showOverlay('sentenceOverlay');}
  function speak(text,lang='en-US'){if(!('speechSynthesis'in window)){showToast('Browser ini belum mendukung text-to-speech.');return;}speechSynthesis.cancel();const utter=new SpeechSynthesisUtterance(text);utter.lang=lang;utter.rate=.88;speechSynthesis.speak(utter);}

  const QUIZ_TYPES={meaning:{label:'Meaning',heading:'WORD MEANING'},synonym:{label:'Synonym',heading:'SYNONYM'},pos:{label:'Part of speech',heading:'PART OF SPEECH'}};
  const POS_OPTIONS={noun:'Noun — kata benda',adjective:'Adjective — kata sifat',verb:'Verb — kata kerja',adverb:'Adverb — kata keterangan',preposition:'Preposition — kata depan',pronoun:'Pronoun — kata ganti',conjunction:'Conjunction — kata hubung',phrase:'Phrase — frasa/ungkapan',other:'Other — jenis kata lainnya'};
  const MEANING_DECOYS=['melakukan sesuatu dengan sangat hati-hati','tempat untuk menyimpan atau meletakkan barang','perasaan senang yang sangat kuat','bergerak dari satu tempat ke tempat lain','sesuatu yang memiliki ukuran sangat besar','membuat keputusan setelah mempertimbangkan pilihan','keadaan yang sulit dipahami atau dijelaskan','seseorang yang membantu orang lain','berlangsung dalam waktu yang singkat','sesuatu yang terjadi secara tidak terduga','menjadi lebih baik dari sebelumnya','berbicara dengan suara yang sangat pelan'];
  const SYNONYM_DECOYS=['abundant','cautious','diminish','fragile','genuine','hesitate','immerse','jeopardy','linger','modify','obscure','persist','reluctant','swift','wary','vivid','yield','tranquil','sturdy','precise'];
  function questionCounts(total){const raw=[.4,.3,.3].map(x=>x*total),counts=raw.map(Math.floor);let left=total-counts.reduce((a,b)=>a+b,0);const order=raw.map((v,i)=>({i,f:v-Math.floor(v)})).sort((a,b)=>b.f-a.f||a.i-b.i);for(let i=0;i<left;i++)counts[order[i].i]++;return {meaning:counts[0],synonym:counts[1],pos:counts[2]};}
  function uniqueOptions(correct,others,decoys){const seen=new Set([norm(correct)]),out=[correct];for(const val of shuffle([...others,...decoys])){const s=String(val||'').trim(),k=norm(s);if(!s||!k||seen.has(k))continue;seen.add(k);out.push(s);if(out.length===4)break;}return shuffle(out);}
  function makeQuizQuestion(type,entry){let correct,options,prompt;const word=entry.word;if(type==='meaning'){correct=entry.meaning;const others=state.vocabulary.filter(v=>v.key!==entry.key).map(v=>v.meaning);options=uniqueOptions(correct,others,MEANING_DECOYS);prompt=entry.isPhrase?`Apa makna frasa “${word}” dalam bahasa Indonesia?`:`Apa arti kata “${word}” dalam bahasa Indonesia?`;}else if(type==='synonym'){correct=shuffle(entry.synonyms||[])[0];const others=state.vocabulary.filter(v=>v.key!==entry.key).flatMap(v=>v.synonyms||[]);options=uniqueOptions(correct,others,SYNONYM_DECOYS);prompt=entry.isPhrase?`Padanan yang paling dekat dengan frasa “${word}” adalah …`:`Sinonim yang paling dekat dengan kata “${word}” adalah …`; }else{correct=POS_OPTIONS[entry.partOfSpeech]||POS_OPTIONS.other;options=shuffle([correct,...shuffle(Object.entries(POS_OPTIONS).filter(([k])=>k!==entry.partOfSpeech).map(([,v])=>v)).slice(0,3)]);prompt=entry.partOfSpeech==='phrase'?`Ungkapan “${word}” termasuk jenis apa?`:`Apa jenis kata (part of speech) dari “${word}”?`;}return {id:crypto.randomUUID(),type,cardKey:entry.key,word,meaning:entry.meaning,partOfSpeech:entry.partOfSpeech,synonyms:[...(entry.synonyms||[])],prompt,options,correctAnswer:correct,selectedAnswer:null,isCorrect:null};}
  function buildQuiz(){const total=Math.min(10,state.vocabulary.length);if(total<3)throw new Error('Kumpulkan minimal 3 kata terlebih dahulu.');const counts=questionCounts(total),used=new Set(),assignments=[];const eligible=shuffle(state.vocabulary.filter(v=>(v.synonyms||[]).length));let synCount=Math.min(counts.synonym,eligible.length);counts.meaning+=counts.synonym-synCount;counts.synonym=synCount;function take(type,count,source){let pool=shuffle(source||state.vocabulary);for(let i=0;i<count;i++){const entry=pool.find(v=>!used.has(v.key))||shuffle(state.vocabulary).find(v=>!used.has(v.key));if(!entry)break;used.add(entry.key);assignments.push({type,entry});}}take('synonym',counts.synonym,eligible);take('meaning',counts.meaning,state.vocabulary);take('pos',counts.pos,state.vocabulary);for(const entry of shuffle(state.vocabulary)){if(assignments.length>=total)break;if(!used.has(entry.key)){used.add(entry.key);assignments.push({type:'meaning',entry});}}return {id:crypto.randomUUID(),date:localDate(),createdAt:new Date().toISOString(),total:assignments.length,score:0,questions:shuffle(assignments).map(x=>makeQuizQuestion(x.type,x.entry)),status:'running',currentIndex:0};}
  function renderQuiz(){const total=state.vocabulary.length,available=Math.min(total,10),canStart=total>=3;$('#quizAvailableCount').textContent=available;$('#startQuizBtn').disabled=!canStart;$('#quizEligibilityMessage').className='notice '+(canStart?'info':'warn');$('#quizEligibilityMessage').textContent=canStart?`Siap! Kuis berisi ${available} soal dari ${available} kartu berbeda.`:`Kamu memiliki ${total} kartu. Kumpulkan ${3-total} kata lagi untuk membuka kuis.`;$('#quizHistoryCount').textContent=`${state.quizzes.length} ${state.quizzes.length===1?'attempt':'attempts'}`;renderQuizHistory();const session=state.quizSession;$('#quizStartPanel').classList.toggle('hidden',!!session&&session.status==='running');$('#quizRunnerPanel').classList.toggle('hidden',!(session&&session.status==='running'));$('#quizResultPanel').classList.toggle('hidden',!(session&&session.status==='complete'));if(session?.status==='running')renderQuizQuestion();if(session?.status==='complete'){const r=session.record;$('#quizResultScore').textContent=`${r.score}/${r.total}`;$('#quizResultText').textContent=`Kamu menjawab ${r.score} dari ${r.total} soal dengan benar. Percobaan disimpan pada ${shortDate(r.date)}.`;}}
  function renderQuizQuestion(){const s=state.quizSession,q=s.questions[s.currentIndex],index=s.currentIndex,total=s.questions.length,type=QUIZ_TYPES[q.type];$('#quizProgressLabel').textContent=`Question ${index+1} of ${total}`;$('#quizProgressType').textContent=type.label;$('#quizProgressBar').style.width=`${((index+1)/total)*100}%`;$('#quizQuestionType').textContent=type.heading;$('#quizPrompt').textContent=q.prompt;$('#quizOptions').innerHTML=q.options.map((option,i)=>{let cls='';if(q.selectedAnswer!==null){if(option===q.correctAnswer)cls=' correct';else if(option===q.selectedAnswer)cls=' wrong';}return `<button class="quiz-option${cls}" data-quiz-option="${i}" ${q.selectedAnswer!==null?'disabled':''}><span class="option-letter">${String.fromCharCode(65+i)}</span>${escapeHTML(option)}</button>`;}).join('');const feedback=$('#quizFeedback');if(q.selectedAnswer!==null){feedback.className=`quiz-feedback ${q.isCorrect?'good':'bad'}`;feedback.innerHTML=q.isCorrect?'<strong>Benar!</strong> Jawabanmu tepat.':'<strong>Belum tepat.</strong> Jawaban yang benar: '+escapeHTML(q.correctAnswer);}else{feedback.className='quiz-feedback hidden';feedback.textContent='';}$('#quizQuestionHint').textContent=q.selectedAnswer===null?'Pilih satu jawaban untuk melanjutkan.':(q.isCorrect?'Jawaban benar.':'Jawaban tersimpan.');$('#nextQuizBtn').disabled=q.selectedAnswer===null;$('#nextQuizBtn').textContent=index===total-1?'Finish quiz':'Next question →';}
  function startQuiz(){try{state.quizSession=buildQuiz();renderQuiz();}catch(err){showToast(err.message);}}
  function answerQuiz(i){const s=state.quizSession;if(!s||s.status!=='running')return;const q=s.questions[s.currentIndex];if(q.selectedAnswer!==null)return;const choice=q.options[i];if(typeof choice!=='string')return;q.selectedAnswer=choice;q.isCorrect=norm(choice)===norm(q.correctAnswer);renderQuizQuestion();}
  async function nextQuiz(){const s=state.quizSession;if(!s||s.status!=='running')return;const q=s.questions[s.currentIndex];if(q.selectedAnswer===null)return;if(s.currentIndex<s.questions.length-1){s.currentIndex++;renderQuizQuestion();return;}const record={id:s.id,date:s.date,createdAt:s.createdAt,total:s.questions.length,score:s.questions.filter(x=>x.isCorrect).length,questions:s.questions.map(x=>({...x,options:[...x.options],synonyms:[...(x.synonyms||[])]}))};await idbPut('quizzes',record);state.quizzes.unshift(record);state.quizSession={status:'complete',record};renderQuiz();showToast(`Kuis selesai: ${record.score}/${record.total}`);}
  function renderQuizHistory(){const list=[...state.quizzes].sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''));$('#quizHistoryList').innerHTML=list.length?list.map(q=>`<button class="quiz-history-item" data-quiz-id="${escapeHTML(q.id)}"><span><span class="quiz-history-date">${escapeHTML(shortDate(q.date))}</span><span class="quiz-history-meta">${escapeHTML(new Intl.DateTimeFormat('id-ID',{hour:'2-digit',minute:'2-digit',timeZone:state.config.timezone}).format(new Date(q.createdAt)))} · ${q.total} questions · Lihat rincian →</span></span><strong class="quiz-score">${q.score}/${q.total}</strong></button>`).join(''):'<div class="empty"><strong>No quiz history yet</strong>Selesaikan kuis pertamamu untuk melihat riwayat di sini.</div>';}
  function openQuizReview(record){$('#quizReviewTitle').textContent=`Quiz score: ${record.score}/${record.total}`;$('#quizReviewSubtitle').textContent=`${shortDate(record.date)} · ${new Intl.DateTimeFormat('id-ID',{hour:'2-digit',minute:'2-digit',timeZone:state.config.timezone}).format(new Date(record.createdAt))}`;$('#quizReviewList').innerHTML=(record.questions||[]).map((q,i)=>{const good=!!q.isCorrect,opts=(q.options||[]).map(option=>{const correct=norm(option)===norm(q.correctAnswer),selected=norm(option)===norm(q.selectedAnswer);const cls=correct?'correct':selected?'wrong':'';const label=correct&&selected?'Jawabanmu · Benar':correct?'Kunci jawaban':selected?'Jawabanmu · Salah':'';return `<div class="quiz-review-option ${cls}"><span>${escapeHTML(option)}</span>${label?`<small>${label}</small>`:''}</div>`;}).join('');return `<article class="quiz-review-question"><div class="quiz-review-head"><span class="quiz-question-type">${escapeHTML(QUIZ_TYPES[q.type]?.label||q.type)}</span><span class="pos-tag quiz-review-status ${good?'is-correct':'is-incorrect'}">${good?'Correct':'Incorrect'}</span></div><p class="quiz-review-prompt">${i+1}. ${escapeHTML(q.prompt)}</p>${opts}<div class="meta quiz-review-answer">Jawabanmu: <strong>${escapeHTML(q.selectedAnswer||'Tidak dijawab')}</strong>${good?'':' · Jawaban benar: '+escapeHTML(q.correctAnswer)}</div></article>`;}).join('');showOverlay('quizReviewOverlay');}

  function setPage(page){state.currentPage=page;$$('.page').forEach(p=>p.classList.toggle('hidden',p.id!==`page-${page}`));$$('[data-page]').forEach(b=>{const active=b.dataset.page===page;b.classList.toggle('active',active);if(active)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});if(page==='vocabulary')renderVocab();if(page==='sentences')renderSentences();if(page==='quiz')renderQuiz();window.scrollTo({top:0,behavior:'smooth'});}
  function downloadFile(name,content,type){const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  async function exportData(){const data={app:'Daily English',version:3,exportedAt:new Date().toISOString(),vocabulary:state.vocabulary,sentences:state.sentences,quizzes:state.quizzes};downloadFile(`daily-english-backup-${localDate()}.json`,JSON.stringify(data,null,2),'application/json');showToast('Backup berhasil diunduh.');}
  async function importBackup(file){const data=JSON.parse(await file.text());if(!Array.isArray(data.vocabulary)||!Array.isArray(data.sentences))throw new Error('Format backup Daily English tidak valid.');for(const v of data.vocabulary)if(v.key)await idbPut('vocabulary',v);for(const s of data.sentences)if(s.id&&s.text)await idbPut('sentences',s);for(const q of data.quizzes||[])if(q.id&&Array.isArray(q.questions))await idbPut('quizzes',q);state.vocabulary=await idbGetAll('vocabulary');await migrateLegacyBeVocabulary();await migrateReviewedVocabularyCards();await migrateStandaloneArticleCards();state.sentences=await idbGetAll('sentences');state.quizzes=await idbGetAll('quizzes');renderStats();renderVocab();renderSentences();renderQuiz();renderBankCount();showToast('Backup berhasil diimpor.');}
  async function testProviders(){const status=$('#providerTestStatus');status.textContent='Checking…';const results=[];const checks=[['Tatoeba',()=>{const p=state.config.providers.sentences,u=new URL(p.baseUrl);u.searchParams.set('lang',p.language||'eng');u.searchParams.set('trans:lang',p.translationLanguage||'ind');u.searchParams.set('trans:is_direct','yes');u.searchParams.set('trans:is_unapproved','no');u.searchParams.set('trans:is_orphan','no');u.searchParams.set('is_unapproved','no');u.searchParams.set('is_orphan','no');u.searchParams.set('word_count','8-20');u.searchParams.set('sort','random');u.searchParams.set('limit','2');return withTimeout(u.toString(),{headers:{Accept:'application/json'}},9000);}],['Dictionary',()=>withTimeout(state.config.providers.dictionary.baseUrl+'hello',{},6000)],['Datamuse',()=>{const u=new URL(state.config.providers.synonyms.baseUrl);u.searchParams.set('rel_syn','happy');u.searchParams.set('max','1');return withTimeout(u.toString(),{},6000);}],['Google Dictionary',()=>{const u=new URL(state.config.providers.translation.baseUrl);u.searchParams.set('client','gtx');u.searchParams.set('sl','en');u.searchParams.set('tl','id');u.searchParams.append('dt','t');u.searchParams.append('dt','bd');u.searchParams.set('q','hello');return withTimeout(u.toString(),{},6000);}]];for(const [name,fn] of checks){try{const r=await fn();if(!r.ok){results.push(`${name}: HTTP ${r.status}`);continue;}const data=await r.json();results.push(`${name}: ${name==='Tatoeba'?(Array.isArray(data.data)?`OK (${data.data.length} results)`:'invalid response'):'OK'}`);}catch(e){results.push(`${name}: unavailable (${e.name==='AbortError'?'timeout':e.message})`);}}status.textContent=results.join(' · ');}
  async function resetRotation(){if(state.sentenceRequestPromise)return;try{await selectDailySet(true,true);renderLessons();renderStats();renderSentences();renderBankCount();showToast('Rotasi kalimat diulang. Arsip dan koleksi tetap tersimpan.');}catch(error){setStatus(`Gagal memuat set kalimat: ${error.message||'Kesalahan tidak diketahui.'}`,false);showToast(error.message||'Gagal mengulang rotasi kalimat.');}}
  function displayProfileName(){return state.profile?.name?.trim()||'Anonymous / Guest';}
  function profileInitial(name){const clean=String(name||'').trim();return clean?clean[0].toUpperCase():'G';}
  function renderAvatarEl(el,name,avatar){
    if(!el)return;
    if(avatar){el.innerHTML=`<img src="${escapeHTML(avatar)}" alt="${escapeHTML(name)}">`;}
    else{el.textContent=profileInitial(name);}
  }
  function renderProfileAndStreak(){
    const name=displayProfileName(),avatar=state.profile?.avatar||'';
    const current=Number(state.streak?.current||0);
    renderAvatarEl($('#sidebarAvatar'),name,avatar);
    const sName=$('#sidebarName');if(sName)sName.textContent=name;
    const sStreak=$('#sidebarStreak');if(sStreak)sStreak.textContent=`🔥 ${current} day streak`;
    const uStreak=$('#streakCountPill');if(uStreak)uStreak.textContent=String(current);
    const statStreak=$('#statStreak');if(statStreak)statStreak.textContent=String(current);
  }
  async function loadProfile(){
    const saved=await idbGet('meta','profile');
    state.profile={name:saved?.name||'',avatar:saved?.avatar||''};
    renderProfileAndStreak();
  }
  async function saveProfile(name,avatar){
    state.profile={name:String(name||'').trim().slice(0,60),avatar:String(avatar||'')};
    await idbPut('meta',{key:'profile',...state.profile,updatedAt:new Date().toISOString()});
    renderProfileAndStreak();
  }
  async function recordDailyVisit(date=localDate()){
    const saved=(await idbGet('meta','streak'))||{key:'streak',current:0,longest:0,lastVisitDate:'',history:[]};
    const yesterday=yesterdayDate(date);
    let current=Number(saved.current||0);
    if(saved.lastVisitDate===date){
      if(current<1)current=1;
    }else if(saved.lastVisitDate===yesterday){
      current+=1;
    }else{
      current=1;
    }
    const longest=Math.max(Number(saved.longest||0),current);
    const history=[...new Set([...(Array.isArray(saved.history)?saved.history:[]),date])].sort().slice(-365);
    state.streak={current,longest,lastVisitDate:date,history};
    await idbPut('meta',{key:'streak',...state.streak,updatedAt:new Date().toISOString()});
    renderProfileAndStreak();
    return state.streak;
  }
  function resolveThemeMode(mode){
    if(mode==='system')return window.matchMedia?.('(prefers-color-scheme: dark)').matches?'dark':'light';
    return mode==='dark'?'dark':'light';
  }
  function renderThemeControls(){
    const mode=state.theme?.mode||'light',accent=state.theme?.accent||'emerald';
    $$('[data-theme-mode]').forEach(btn=>btn.classList.toggle('active',btn.dataset.themeMode===mode));
    $$('[data-accent-choice]').forEach(btn=>btn.classList.toggle('active',btn.dataset.accentChoice===accent));
  }
  function applyTheme(theme=state.theme){
    const mode=theme?.mode||'light',accent=theme?.accent||'emerald';
    const resolved=resolveThemeMode(mode);
    document.documentElement.setAttribute('data-theme',resolved);
    document.documentElement.setAttribute('data-theme-mode',mode);
    document.documentElement.setAttribute('data-accent',accent);
    const metaTheme=document.querySelector('meta[name="theme-color"]');
    if(metaTheme)metaTheme.setAttribute('content',resolved==='dark'?'#0b1120':'#f7f8fa');
    renderThemeControls();
  }
  async function loadTheme(){
    let local={};
    try{local=JSON.parse(localStorage.getItem('daily-english-theme')||'{}');}catch{}
    const saved=await idbGet('meta','theme');
    state.theme={
      mode:saved?.mode||local?.mode||'light',
      accent:saved?.accent||local?.accent||'emerald'
    };
    try{localStorage.setItem('daily-english-theme',JSON.stringify(state.theme));}catch{}
    applyTheme(state.theme);
  }
  async function saveTheme(partial){
    state.theme={...state.theme,...partial};
    applyTheme(state.theme);
    try{localStorage.setItem('daily-english-theme',JSON.stringify(state.theme));}catch{}
    try{if(state.db)await idbPut('meta',{key:'theme',...state.theme,updatedAt:new Date().toISOString()});}catch(err){console.warn('Theme save to IndexedDB failed:',err);}
  }
  function renderStreakCalendar(){
    const historySet=new Set(Array.isArray(state.streak?.history)?state.streak.history:[]);
    const sortedHistory=[...historySet].sort();
    const today=localDate();
    const firstActiveDate=sortedHistory[0]||today;
    const [todayY,todayM]=today.split('-').map(Number);
    let year=state.streakCalendar.year||todayY;
    let month=state.streakCalendar.month||todayM;
    state.streakCalendar={year,month};

    const currentEl=$('#streakCalCurrent'),longestEl=$('#streakCalLongest'),totalEl=$('#streakCalTotalDays');
    if(currentEl)currentEl.textContent=String(state.streak?.current||0);
    if(longestEl)longestEl.textContent=String(state.streak?.longest||0);
    if(totalEl)totalEl.textContent=String(historySet.size);

    const monthDate=new Date(Date.UTC(year,month-1,1,12,0,0));
    const monthLabel=$('#streakCalMonthLabel');
    if(monthLabel)monthLabel.textContent=new Intl.DateTimeFormat('id-ID',{month:'long',year:'numeric',timeZone:'UTC'}).format(monthDate);

    const nextBtn=$('#streakCalNextBtn');
    if(nextBtn)nextBtn.disabled=(year>todayY||(year===todayY&&month>=todayM));

    const firstWeekday=new Date(Date.UTC(year,month-1,1)).getUTCDay();
    const daysInMonth=new Date(Date.UTC(year,month,0)).getUTCDate();
    const cells=[];
    for(let i=0;i<firstWeekday;i++)cells.push('<div class="streak-cal-cell is-empty" aria-hidden="true"></div>');
    for(let day=1;day<=daysInMonth;day++){
      const iso=`${year}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
      const isToday=iso===today;
      const isFuture=iso>today;
      const isOn=historySet.has(iso);
      const isSkip=!isOn&&!isFuture&&iso<today&&iso>=firstActiveDate;
      const classes=['streak-cal-cell'];
      if(isOn)classes.push('is-on');
      else if(isSkip)classes.push('is-skip');
      if(isToday)classes.push('is-today');
      if(isFuture)classes.push('is-future');
      const statusText=isOn?'On (Aktif)':isSkip?'Skip day':isFuture?'Mendatang':'Belum mulai';
      cells.push(`<div class="${classes.join(' ')}" title="${escapeHTML(`${shortDate(iso)} · ${statusText}`)}"><span>${day}</span>${(isOn||isSkip)?'<i class="streak-cal-dot" aria-hidden="true"></i>':''}</div>`);
    }
    const grid=$('#streakCalGrid');
    if(grid)grid.innerHTML=cells.join('');
  }
  function openStreakCalendar(){
    const [y,m]=localDate().split('-').map(Number);
    state.streakCalendar={year:y,month:m};
    renderStreakCalendar();
    showOverlay('streakOverlay');
  }
  function resizeImageToDataUrl(file,maxSize=160){
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onerror=()=>reject(new Error('Gagal membaca file gambar.'));
      reader.onload=()=>{
        const img=new Image();
        img.onerror=()=>reject(new Error('Format gambar tidak didukung.'));
        img.onload=()=>{
          const scale=Math.min(1,maxSize/Math.max(img.width||1,img.height||1));
          const w=Math.max(1,Math.round(img.width*scale)),h=Math.max(1,Math.round(img.height*scale));
          const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
          const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0,w,h);
          resolve(canvas.toDataURL('image/jpeg',0.85));
        };
        img.src=String(reader.result||'');
      };
      reader.readAsDataURL(file);
    });
  }
  async function buildDailyReportHTML(date=localDate()){
    const sentencesToday=state.sentences.filter(s=>s.date===date||s.lastUsedDate===date);
    const vocabAddedToday=state.vocabulary.filter(v=>localDateOf(v.firstSeen)===date);
    const activity=await idbGet('meta',`activity:${date}`);
    const clickCount=Math.max(Number(activity?.sentenceWordClicks||0),vocabAddedToday.length);
    const addedCount=Math.max(Number(activity?.vocabAdded||0),vocabAddedToday.length);
    const quizzesToday=state.quizzes.filter(q=>q.date===date||localDateOf(q.createdAt)===date).sort((a,b)=>(a.createdAt||'').localeCompare(b.createdAt||''));
    const totalQuestions=quizzesToday.reduce((n,q)=>n+(q.total||0),0);
    const totalCorrect=quizzesToday.reduce((n,q)=>n+(q.score||0),0);
    const avgPct=totalQuestions?Math.round((totalCorrect/totalQuestions)*100):0;
    const tz=state.config?.timezone||'Asia/Jakarta';
    const timeFmt=iso=>iso?new Intl.DateTimeFormat('id-ID',{hour:'2-digit',minute:'2-digit',timeZone:tz}).format(new Date(iso)):'—';
    const learnerName=displayProfileName(),avatar=state.profile?.avatar||'';
    const avatarHtml=avatar?`<img src="${escapeHTML(avatar)}" alt="${escapeHTML(learnerName)}">`:escapeHTML(profileInitial(learnerName));
    const streakDays=Number(state.streak?.current||0),longestDays=Number(state.streak?.longest||0);
    const sentenceRows=sentencesToday.length?`<table class="print-table"><thead><tr><th>Level</th><th>Kalimat Inggris</th><th>Arti Bahasa Indonesia</th></tr></thead><tbody>${sentencesToday.map(s=>`<tr><td>${escapeHTML(levelLabel(s.level))}</td><td>${escapeHTML(s.text)}</td><td>${escapeHTML(s.translation||'—')}</td></tr>`).join('')}</tbody></table>`:'<p class="print-empty">Belum ada kalimat yang didapat hari ini.</p>';
    const vocabRows=vocabAddedToday.length?`<table class="print-table"><thead><tr><th>Kata / Frasa</th><th>Jenis</th><th>Makna</th></tr></thead><tbody>${vocabAddedToday.map(v=>`<tr><td><strong>${escapeHTML(v.word)}</strong></td><td>${escapeHTML(v.isPhrase?(v.phraseType||'Phrase'):(POS_LABELS[v.partOfSpeech]||v.partOfSpeech||'Other'))}</td><td>${escapeHTML(v.meaning||'—')}</td></tr>`).join('')}</tbody></table>`:'<p class="print-empty">Belum ada penambahan kosakata baru hari ini.</p>';
    const quizRows=quizzesToday.length?quizzesToday.map((q,idx)=>{
      const pct=q.total?Math.round((q.score/q.total)*100):0;
      const items=(q.questions||[]).map((item,qIdx)=>{
        const qType=QUIZ_TYPES[item.type]?.label||item.type||'';
        const promptText=item.prompt||`Soal kata "${item.word||''}"`;
        const userAns=item.selectedAnswer||'Tidak dijawab';
        const keyAns=item.correctAnswer||'—';
        const statusCls=item.isCorrect?'is-good':'is-bad';
        return `<tr><td>${qIdx+1}</td><td>${escapeHTML(qType)}</td><td>${escapeHTML(promptText)}</td><td>${escapeHTML(userAns)}</td><td>${escapeHTML(keyAns)}</td><td><span class="print-badge ${statusCls}">${item.isCorrect?'Benar':'Salah'}</span></td></tr>`;
      }).join('');
      return `<div class="print-quiz-card"><div class="print-quiz-head"><span>Kuis #${idx+1} · Pukul ${escapeHTML(timeFmt(q.createdAt))}</span><span>Skor: ${q.score}/${q.total} (${pct}%)</span></div><table class="print-table print-quiz-table"><thead><tr><th>#</th><th>Tipe</th><th>Soal</th><th>Jawabanmu</th><th>Kunci Jawaban</th><th>Hasil</th></tr></thead><tbody>${items}</tbody></table></div>`;
    }).join(''):'<p class="print-empty">Belum ada kuis yang dikerjakan hari ini.</p>';
    return `
      <header class="print-header">
        <div>
          <div class="print-eyebrow">Daily English · Laporan Harian</div>
          <h1>Daily Learning Report</h1>
          <div class="print-profile">
            <div class="print-avatar">${avatarHtml}</div>
            <div>
              <div class="print-profile-name">${escapeHTML(learnerName)}</div>
              <div class="print-profile-streak">🔥 Daily Streak: ${streakDays} hari (Terbaik: ${longestDays} hari)</div>
            </div>
          </div>
        </div>
        <div class="print-meta"><div><strong>${escapeHTML(shortDate(date))}</strong></div><div>Dicetak: ${escapeHTML(timeFmt(new Date().toISOString()))} (${escapeHTML(tz)})</div></div>
      </header>
      <section class="print-summary">
        <div class="print-stat"><strong>${sentencesToday.length}</strong><span>Kalimat Didapat</span><small>Kalimat dipelajari hari ini</small></div>
        <div class="print-stat"><strong>${addedCount}</strong><span>Penambahan Kosakata</span><small>${clickCount} kali klik kata di kalimat</small></div>
        <div class="print-stat"><strong>${quizzesToday.length}</strong><span>Kuis Dikerjakan</span><small>${quizzesToday.length?`Total skor ${totalCorrect}/${totalQuestions} (${avgPct}%)`:'Belum ada kuis hari ini'}</small></div>
      </section>
      <section class="print-section"><h2>1. Kalimat yang Didapat Hari Ini (${sentencesToday.length})</h2>${sentenceRows}</section>
      <section class="print-section"><h2>2. Penambahan Kosakata via Klik Kata (${addedCount} baru · ${clickCount} klik)</h2>${vocabRows}</section>
      <section class="print-section"><h2>3. Riwayat &amp; Hasil Kuis Hari Ini (${quizzesToday.length} kali)</h2>${quizRows}</section>
    `;
  }
  async function printDailyReport(){
    const el=$('#printReport');
    if(!el)return;
    el.innerHTML=await buildDailyReportHTML(localDate());
    window.print();
  }
  async function resetAllData(){
    if(state.sentenceRequestPromise)return;
    if(!window.confirm('Yakin ingin menghapus SEMUA data kosakata, kalimat tersimpan, riwayat kuis, dan progres harian? Tindakan ini tidak dapat dibatalkan.'))return;
    for(const store of ['sentences','vocabulary','meta','quizzes'])await idbClear(store);
    bilingualCache.clear();
    state.vocabulary=[];state.sentences=[];state.quizzes=[];state.tatoebaPool=[];state.daily=[];state.quizSession=null;state.selectedWord=null;state.selectedSentence=null;state.rotationCycle=0;state.profile={name:'',avatar:''};state.streak={current:0,longest:0,lastVisitDate:'',history:[]};
    await recordDailyVisit();
    closeOverlay('settingsOverlay');
    try{await selectDailySet(true);}catch(e){setStatus(`Data direset. Kalimat gagal dimuat: ${e.message||'offline'}`,false);}
    renderLessons();renderStats();renderVocab();renderSentences();renderQuiz();renderBankCount();renderProfileAndStreak();
    showToast('Semua data dan progres berhasil direset.');
  }
  async function openSettings(){
    renderProviders();renderBankCount();renderThemeControls();$('#providerTestStatus').textContent='';
    const nameInput=$('#profileNameInput');if(nameInput)nameInput.value=state.profile?.name||'';
    renderAvatarEl($('#settingsAvatarPreview'),displayProfileName(),state.profile?.avatar||'');
    $('#removeProfilePhotoBtn')?.classList.toggle('hidden',!(state.profile?.avatar));
    showOverlay('settingsOverlay');
  }

  function bind(){
    $$('[data-page]').forEach(b=>b.addEventListener('click',()=>setPage(b.dataset.page)));$$('[data-goto]').forEach(b=>b.addEventListener('click',()=>setPage(b.dataset.goto)));$('#settingsBtn').addEventListener('click',openSettings);$('#sidebarProfileBtn')?.addEventListener('click',openSettings);
    $('#sidebarStreak')?.addEventListener('click',e=>{e.stopPropagation();openStreakCalendar();});
    $$('[data-open-streak]').forEach(el=>el.addEventListener('click',openStreakCalendar));
    $('#streakCalPrevBtn')?.addEventListener('click',()=>{let {year,month}=state.streakCalendar;month-=1;if(month<1){month=12;year-=1;}state.streakCalendar={year,month};renderStreakCalendar();});
    $('#streakCalNextBtn')?.addEventListener('click',()=>{let {year,month}=state.streakCalendar;month+=1;if(month>12){month=1;year+=1;}state.streakCalendar={year,month};renderStreakCalendar();});
    $$('[data-theme-mode]').forEach(btn=>btn.addEventListener('click',()=>saveTheme({mode:btn.dataset.themeMode})));
    $$('[data-accent-choice]').forEach(btn=>btn.addEventListener('click',()=>saveTheme({accent:btn.dataset.accentChoice})));
    $$('[data-close]').forEach(btn=>btn.addEventListener('click',()=>closeOverlay(btn.dataset.close)));
    window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change',()=>{if(state.theme.mode==='system')applyTheme(state.theme);});
    $('#saveProfileBtn')?.addEventListener('click',async()=>{await saveProfile($('#profileNameInput')?.value||'',state.profile?.avatar||'');renderAvatarEl($('#settingsAvatarPreview'),displayProfileName(),state.profile?.avatar||'');showToast('Profil tersimpan.');});
    $('#uploadProfilePhotoBtn')?.addEventListener('click',()=>$('#profilePhotoInput')?.click());
    $('#profilePhotoInput')?.addEventListener('change',async e=>{const f=e.target.files?.[0];if(f){try{const dataUrl=await resizeImageToDataUrl(f);await saveProfile($('#profileNameInput')?.value||state.profile?.name||'',dataUrl);renderAvatarEl($('#settingsAvatarPreview'),displayProfileName(),dataUrl);$('#removeProfilePhotoBtn')?.classList.remove('hidden');showToast('Foto profil diperbarui.');}catch(err){showToast(err.message||'Gagal memuat foto.');}}e.target.value='';});
    $('#removeProfilePhotoBtn')?.addEventListener('click',async()=>{await saveProfile($('#profileNameInput')?.value||state.profile?.name||'','');renderAvatarEl($('#settingsAvatarPreview'),displayProfileName(),'');$('#removeProfilePhotoBtn')?.classList.add('hidden');showToast('Foto profil dihapus.');});
    $('#nextSetBtn').addEventListener('click',async()=>{if(state.sentenceRequestPromise||state.sentenceLoading)return;try{await selectDailySet(true);renderLessons();renderStats();renderSentences();renderBankCount();showToast('Set kalimat baru dipilih.');}catch(e){setStatus(`Gagal memuat set kalimat: ${e.message||'Kesalahan tidak diketahui.'}`,false);showToast(e.message||'Kalimat belum berhasil dimuat.');}});
    $('#sentenceBankBtn').addEventListener('click',()=>{setPage('sentences');showToast('Sentence Collection berisi kalimat yang sudah pernah dipelajari.');});
    $('#printReportBtn')?.addEventListener('click',printDailyReport);
    $('#vocabSearch').addEventListener('input',renderVocab);$('#posFilter').addEventListener('change',renderVocab);$('#sentenceSearch').addEventListener('input',renderSentences);$('#levelFilter').addEventListener('change',renderSentences);
    $('#exportBtn').addEventListener('click',exportData);$('#backupBtn').addEventListener('click',exportData);$('#exportSentencesBtn').addEventListener('click',()=>downloadFile(`daily-english-sentences-${localDate()}.json`,JSON.stringify(state.sentences,null,2),'application/json'));$('#importBtn').addEventListener('click',()=>$('#importFile').click());$('#resetAllDataBtn')?.addEventListener('click',resetAllData);$('#importFile').addEventListener('change',async e=>{const f=e.target.files?.[0];if(f)try{await importBackup(f);}catch(err){showToast('Import gagal: '+err.message);}e.target.value='';});$('#testProvidersBtn').addEventListener('click',testProviders);$('#resetRotationBtn').addEventListener('click',resetRotation);
    $('#startQuizBtn').addEventListener('click',startQuiz);$('#nextQuizBtn').addEventListener('click',nextQuiz);$('#newQuizBtn').addEventListener('click',()=>{state.quizSession=null;renderQuiz();startQuiz();});$('#reviewLatestQuizBtn').addEventListener('click',()=>{const r=state.quizSession?.record||state.quizzes[0];if(r)openQuizReview(r);});$('#quizOptions').addEventListener('click',e=>{const option=e.target.closest('[data-quiz-option]');if(option)answerQuiz(Number(option.dataset.quizOption));});
    $('#speakWordBtn').addEventListener('click',()=>{if(state.selectedWord?.audio){const audio=new Audio(state.selectedWord.audio.startsWith('//')?'https:'+state.selectedWord.audio:state.selectedWord.audio);audio.play().catch(()=>speak(state.selectedWord.word));}else if(state.selectedWord)speak(state.selectedWord.word);});$('#speakSentenceBtn').addEventListener('click',()=>state.selectedSentence&&speak(state.selectedSentence.text));
    document.addEventListener('click', async e => {
      const target = e.target instanceof Element ? e.target : e.target?.parentElement;
      if (!target) return;
      const themeBtn = target.closest('.theme-mode-btn[data-theme-mode]');
      if (themeBtn) { saveTheme({ mode: themeBtn.dataset.themeMode }); return; }
      const accentBtn = target.closest('.accent-swatch[data-accent-choice]');
      if (accentBtn) { saveTheme({ accent: accentBtn.dataset.accentChoice }); return; }
      const close = target.closest('[data-close]');
      if (close) { closeOverlay(close.dataset.close); return; }
      if (target.classList.contains('overlay')) { target.classList.remove('open'); return; }
      const phrase = target.closest('[data-phrase]');
      if (phrase) { openWord(phrase.dataset.phrase, phrase.dataset.context, true); return; }
      const word = target.closest('[data-word]');
      if (word) { openWord(word.dataset.word, word.dataset.context, true); return; }
      const speakBtn = target.closest('[data-speak]');
      if (speakBtn) { const s = state.daily[Number(speakBtn.dataset.speak)]; if (s) speak(s.text); return; }
      const review = target.closest('[data-review]');
      if (review) { const s = state.daily[Number(review.dataset.review)]; if (s) showSentence(s); return; }
      const vocab = target.closest('[data-vocab-key]');
      if (vocab) {
        const v = state.vocabulary.find(x => x.key === vocab.dataset.vocabKey);
        if (v) await openWord(v.word, v.contexts?.at(-1)?.text || '', false);
        return;
      }
      const sent = target.closest('[data-sentence-id]');
      if (sent) {
        if (target.closest('a')) return;
        const s = state.sentences.find(x => x.id === sent.dataset.sentenceId);
        if (s) showSentence(s);
        return;
      }
      const quiz = target.closest('[data-quiz-id]');
      if (quiz) {
        const record = state.quizzes.find(x => x.id === quiz.dataset.quizId);
        if (record) openQuizReview(record);
      }
    });
    document.addEventListener('keydown',e=>{if(e.key==='Escape')$$('.overlay.open').forEach(x=>x.classList.remove('open'));});
  }

  async function loadApp(){setSentenceLoading(true,'Menyiapkan perpustakaan dan materi harian…');state.db=await openDB();await loadConfig();await loadTheme();await loadBank();await loadProfile();await recordDailyVisit();state.vocabulary=await idbGetAll('vocabulary');await migrateLegacyBeVocabulary();await migrateReviewedVocabularyCards();await migrateStandaloneArticleCards();state.sentences=await idbGetAll('sentences');state.quizzes=await idbGetAll('quizzes');const cycle=await idbGet('meta','bankCycle');state.rotationCycle=Number(cycle?.value||0);$('#todayLabel').textContent=formatDate(new Date());await selectDailySet(false);renderLessons();renderStats();renderVocab();renderSentences();renderQuiz();renderBankCount();renderProfileAndStreak();}
  bind();loadApp().catch(error=>{console.error(error);setSentenceLoading(false);setStatus(error.message,false);$('#lessonGrid').innerHTML=`<div class="empty"><strong>Daily sentences could not be loaded</strong>${escapeHTML(error.message)} Pastikan koneksi Tatoeba tersedia atau folder <code>data/sentences.json</code> ikut disalin sebagai cadangan.</div>`;});
})();
