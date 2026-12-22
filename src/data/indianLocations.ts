/**
 * AUTHORITATIVE INDIAN STATES, UNION TERRITORIES & CITIES DATASET
 *
 * Single source of truth for:
 *  - All 28 Indian States and 8 Union Territories with official names and 2-letter codes
 *  - Validated major cities & district headquarters per State/UT
 *  - Shared frontend + backend location validation and Gym ID state-code derivation
 *
 * Extensible cleanly at runtime via controlled Super Admin-only catalog additions
 * (`extraCitiesByStateCode`) without changing form or validation architecture.
 */

export type IndianRegionType = 'STATE' | 'UT';

export interface IndianStateDefinition {
  readonly code: string;
  readonly name: string;
  readonly type: IndianRegionType;
  readonly aliases: readonly string[];
  readonly cities: readonly string[];
}

export const INDIAN_STATES_AND_UTS: readonly IndianStateDefinition[] = Object.freeze([
  // ==================== 28 INDIAN STATES ====================
  {
    code: 'AP',
    name: 'Andhra Pradesh',
    type: 'STATE',
    aliases: ['ap'],
    cities: [
      'Adoni', 'Amalapuram', 'Anakapalle', 'Anantapur', 'Bapatla', 'Bhimavaram',
      'Chilakaluripet', 'Chittoor', 'Dharmavaram', 'Eluru', 'Gudivada', 'Guntakal',
      'Guntur', 'Hindupur', 'Kadapa', 'Kakinada', 'Kurnool', 'Machilipatnam',
      'Madanapalle', 'Mangalagiri', 'Nandyal', 'Narasaraopet', 'Nellore', 'Ongole',
      'Parvathipuram', 'Proddatur', 'Rajahmundry', 'Rayachoti', 'Srikakulam',
      'Tadepalligudem', 'Tadipatri', 'Tenali', 'Tirupati', 'Vijayawada',
      'Visakhapatnam', 'Vizianagaram',
    ],
  },
  {
    code: 'AR',
    name: 'Arunachal Pradesh',
    type: 'STATE',
    aliases: ['ar'],
    cities: [
      'Aalo', 'Anini', 'Basar', 'Bomdila', 'Changlang', 'Daporijo', 'Hawai',
      'Itanagar', 'Khonsa', 'Koloriang', 'Likabali', 'Longding', 'Naharlagun',
      'Namsai', 'Pasighat', 'Roing', 'Seppa', 'Tawang', 'Tezu', 'Yingkiong',
      'Yupia', 'Ziro',
    ],
  },
  {
    code: 'AS',
    name: 'Assam',
    type: 'STATE',
    aliases: ['as'],
    cities: [
      'Amguri', 'Barpeta', 'Biswanath Chariali', 'Bongaigaon', 'Dhemaji', 'Dhubri',
      'Dibrugarh', 'Diphu', 'Dispur', 'Goalpara', 'Golaghat', 'Guwahati',
      'Haflong', 'Hailakandi', 'Hojai', 'Jorhat', 'Karimganj', 'Kokrajhar',
      'Mangaldoi', 'Morigaon', 'Nagaon', 'Nalbari', 'North Lakhimpur', 'Sivasagar',
      'Silchar', 'Tezpur', 'Tinsukia', 'Udalguri',
    ],
  },
  {
    code: 'BR',
    name: 'Bihar',
    type: 'STATE',
    aliases: ['br'],
    cities: [
      'Araria', 'Arrah', 'Arwal', 'Aurangabad', 'Banka', 'Begusarai', 'Bettiah',
      'Bhabua', 'Bhagalpur', 'Bihar Sharif', 'Buxar', 'Chhapra', 'Danapur',
      'Darbhanga', 'Dehri', 'Gaya', 'Gopalganj', 'Hajipur', 'Jamalpur', 'Jamui',
      'Jehanabad', 'Katihar', 'Khagaria', 'Kishanganj', 'Lakhisarai', 'Madhepura',
      'Madhubani', 'Motihari', 'Munger', 'Muzaffarpur', 'Nawada', 'Patna',
      'Purnia', 'Saharsa', 'Samastipur', 'Sasaram', 'Sheikhpura', 'Sheohar',
      'Sitamarhi', 'Siwan', 'Supaul',
    ],
  },
  {
    code: 'CG',
    name: 'Chhattisgarh',
    type: 'STATE',
    aliases: ['chattisgarh', 'cg', 'ct'],
    cities: [
      'Ambikapur', 'Baikunthpur', 'Balod', 'Baloda Bazar', 'Balrampur', 'Bemetara',
      'Bhilai', 'Bijapur', 'Bilaspur', 'Chirmiri', 'Dantewada', 'Dhamtari',
      'Durg', 'Gariaband', 'Jagdalpur', 'Janjgir', 'Jashpur Nagar', 'Kanker',
      'Kawardha', 'Kondagaon', 'Korba', 'Mahasamund', 'Mungeli', 'Narayanpur',
      'Raigarh', 'Raipur', 'Rajnandgaon', 'Sukma', 'Surajpur',
    ],
  },
  {
    code: 'GA',
    name: 'Goa',
    type: 'STATE',
    aliases: ['ga'],
    cities: [
      'Bicholim', 'Calangute', 'Canacona', 'Curchorem', 'Mapusa', 'Margao',
      'Mormugao', 'Panaji', 'Ponda', 'Porvorim', 'Quepem', 'Sanquelim',
      'Sanguem', 'Valpoi', 'Vasco da Gama',
    ],
  },
  {
    code: 'GJ',
    name: 'Gujarat',
    type: 'STATE',
    aliases: ['gj'],
    cities: [
      'Ahmedabad', 'Amreli', 'Anand', 'Ankleshwar', 'Bharuch', 'Bhavnagar',
      'Bhuj', 'Botad', 'Chhota Udaipur', 'Dahod', 'Deesa', 'Gandhidham',
      'Gandhinagar', 'Godhra', 'Gondal', 'Himatnagar', 'Jamnagar', 'Jetpur',
      'Junagadh', 'Kalol', 'Khambhalia', 'Lunawada', 'Mehsana', 'Modasa',
      'Morbi', 'Nadiad', 'Navsari', 'Palanpur', 'Patan', 'Porbandar', 'Rajkot',
      'Rajpipla', 'Surat', 'Surendranagar', 'Vadodara', 'Valsad', 'Vapi',
      'Veraval', 'Vyara',
    ],
  },
  {
    code: 'HR',
    name: 'Haryana',
    type: 'STATE',
    aliases: ['hr'],
    cities: [
      'Ambala', 'Bahadurgarh', 'Bhiwani', 'Charkhi Dadri', 'Faridabad',
      'Fatehabad', 'Gurugram', 'Hisar', 'Jhajjar', 'Jind', 'Kaithal', 'Karnal',
      'Kurukshetra', 'Mahendragarh', 'Manesar', 'Narnaul', 'Nuh', 'Palwal',
      'Panchkula', 'Panipat', 'Rewari', 'Rohtak', 'Sirsa', 'Sonipat', 'Thanesar',
      'Yamunanagar',
    ],
  },
  {
    code: 'HP',
    name: 'Himachal Pradesh',
    type: 'STATE',
    aliases: ['hp'],
    cities: [
      'Baddi', 'Bilaspur', 'Chamba', 'Dalhousie', 'Dharamshala', 'Hamirpur',
      'Kangra', 'Kasauli', 'Keylong', 'Kullu', 'Manali', 'Mandi', 'Nahan',
      'Palampur', 'Paonta Sahib', 'Reckong Peo', 'Shimla', 'Solan', 'Sundernagar',
      'Una',
    ],
  },
  {
    code: 'JH',
    name: 'Jharkhand',
    type: 'STATE',
    aliases: ['jh'],
    cities: [
      'Adityapur', 'Bokaro Steel City', 'Chaibasa', 'Chatra', 'Daltonganj',
      'Deoghar', 'Dhanbad', 'Dumka', 'Garhwa', 'Giridih', 'Godda', 'Gumla',
      'Hazaribagh', 'Jamshedpur', 'Jamtara', 'Khunti', 'Koderma', 'Latehar',
      'Lohardaga', 'Medininagar', 'Pakur', 'Phusro', 'Ramgarh', 'Ranchi',
      'Sahibganj', 'Seraikela', 'Simdega',
    ],
  },
  {
    code: 'KA',
    name: 'Karnataka',
    type: 'STATE',
    aliases: ['ka'],
    cities: [
      'Bagalkote', 'Ballari', 'Belagavi', 'Bengaluru', 'Bidar', 'Chamarajanagar',
      'Chikkaballapur', 'Chikkamagaluru', 'Chitradurga', 'Davanagere', 'Dharwad',
      'Gadag', 'Hassan', 'Haveri', 'Hosapete', 'Hubballi', 'Kalaburagi', 'Karwar',
      'Kolar', 'Koppal', 'Madikeri', 'Mandya', 'Mangaluru', 'Manipal', 'Mysuru',
      'Raichur', 'Ramanagara', 'Shivamogga', 'Tumakuru', 'Udupi', 'Vijayapura',
      'Yadgir',
    ],
  },
  {
    code: 'KL',
    name: 'Kerala',
    type: 'STATE',
    aliases: ['kl'],
    cities: [
      'Alappuzha', 'Aluva', 'Angamaly', 'Chalakudy', 'Chengannur', 'Guruvayur',
      'Idukki', 'Kalpetta', 'Kanhangad', 'Kannur', 'Kasaragod', 'Kayamkulam',
      'Kochi', 'Kollam', 'Kottayam', 'Kozhikode', 'Malappuram', 'Manjeri',
      'Muvattupuzha', 'Nedumangad', 'Neyyattinkara', 'Pala', 'Palakkad',
      'Pathanamthitta', 'Payyannur', 'Perinthalmanna', 'Ponnani', 'Thalassery',
      'Thiruvalla', 'Thiruvananthapuram', 'Thodupuzha', 'Thrissur', 'Tirur',
      'Vatakara',
    ],
  },
  {
    code: 'MP',
    name: 'Madhya Pradesh',
    type: 'STATE',
    aliases: ['mp'],
    cities: [
      'Agar Malwa', 'Alirajpur', 'Anuppur', 'Ashoknagar', 'Balaghat', 'Barwani',
      'Betul', 'Bhind', 'Bhopal', 'Burhanpur', 'Chhatarpur', 'Chhindwara',
      'Damoh', 'Datia', 'Dewas', 'Dhar', 'Dindori', 'Guna', 'Gwalior', 'Harda',
      'Hoshangabad', 'Indore', 'Itarsi', 'Jabalpur', 'Jhabua', 'Katni', 'Khandwa',
      'Khargone', 'Mandla', 'Mandsaur', 'Morena', 'Narmadapuram', 'Narsinghpur',
      'Neemuch', 'Niwari', 'Panna', 'Pithampur', 'Raisen', 'Rajgarh', 'Ratlam',
      'Rewa', 'Sagar', 'Satna', 'Sehore', 'Seoni', 'Shahdol', 'Shajapur',
      'Sheopur', 'Shivpuri', 'Sidhi', 'Singrauli', 'Tikamgarh', 'Ujjain',
      'Umaria', 'Vidisha',
    ],
  },
  {
    code: 'MH',
    name: 'Maharashtra',
    type: 'STATE',
    aliases: ['mh'],
    cities: [
      'Ahmednagar', 'Akola', 'Alibag', 'Amravati', 'Aurangabad', 'Baramati',
      'Beed', 'Bhandara', 'Bhiwandi', 'Bhusawal', 'Buldhana', 'Chandrapur',
      'Chhatrapati Sambhajinagar', 'Dharashiv', 'Dhule', 'Gadchiroli', 'Gondia',
      'Hingoli', 'Ichalkaranji', 'Jalgaon', 'Jalna', 'Kalyan-Dombivli', 'Karad',
      'Kolhapur', 'Latur', 'Malegaon', 'Mira-Bhayandar', 'Mumbai', 'Nagpur',
      'Nanded', 'Nandurbar', 'Nashik', 'Navi Mumbai', 'Osmanabad', 'Palghar',
      'Panvel', 'Parbhani', 'Pimpri-Chinchwad', 'Pune', 'Ratnagiri', 'Sangli',
      'Satara', 'Sindhudurg', 'Solapur', 'Thane', 'Ulhasnagar', 'Vasai-Virar',
      'Wardha', 'Washim', 'Yavatmal',
    ],
  },
  {
    code: 'MN',
    name: 'Manipur',
    type: 'STATE',
    aliases: ['mn'],
    cities: [
      'Bishnupur', 'Chandel', 'Churachandpur', 'Imphal', 'Jiribam', 'Kakching',
      'Kamjong', 'Kangpokpi', 'Moreh', 'Noney', 'Pherzawl', 'Senapati',
      'Tamenglong', 'Tengnoupal', 'Thoubal', 'Ukhrul',
    ],
  },
  {
    code: 'ML',
    name: 'Meghalaya',
    type: 'STATE',
    aliases: ['ml'],
    cities: [
      'Ampati', 'Baghmara', 'Cherrapunji', 'Jowai', 'Khliehriat', 'Mairang',
      'Mawkyrwat', 'Nongpoh', 'Nongstoin', 'Resubelpara', 'Shillong', 'Tura',
      'Williamnagar',
    ],
  },
  {
    code: 'MZ',
    name: 'Mizoram',
    type: 'STATE',
    aliases: ['mz'],
    cities: [
      'Aizawl', 'Champhai', 'Hnahthial', 'Khawzawl', 'Kolasib', 'Lawngtlai',
      'Lunglei', 'Mamit', 'Saiha', 'Saitual', 'Serchhip',
    ],
  },
  {
    code: 'NL',
    name: 'Nagaland',
    type: 'STATE',
    aliases: ['nl'],
    cities: [
      'Chumoukedima', 'Dimapur', 'Kiphire', 'Kohima', 'Longleng', 'Mokokchung',
      'Mon', 'Niuland', 'Noklak', 'Peren', 'Phek', 'Shamator', 'Tseminyu',
      'Tuensang', 'Wokha', 'Zunheboto',
    ],
  },
  {
    code: 'OD',
    name: 'Odisha',
    type: 'STATE',
    aliases: ['orissa', 'od', 'or'],
    cities: [
      'Angul', 'Balangir', 'Balasore', 'Bargarh', 'Baripada', 'Berhampur',
      'Bhadrak', 'Bhawanipatna', 'Bhubaneswar', 'Boudh', 'Brahmapur', 'Cuttack',
      'Deogarh', 'Dhenkanal', 'Jagatsinghpur', 'Jajpur', 'Jeypore', 'Jharsuguda',
      'Kendrapara', 'Kendujhar', 'Khordha', 'Koraput', 'Malkangiri', 'Nabarangpur',
      'Nayagarh', 'Nuapada', 'Paradeep', 'Paralakhemundi', 'Phulbani', 'Puri',
      'Rayagada', 'Rourkela', 'Sambalpur', 'Subarnapur', 'Sundargarh',
    ],
  },
  {
    code: 'PB',
    name: 'Punjab',
    type: 'STATE',
    aliases: ['pb'],
    cities: [
      'Abohar', 'Amritsar', 'Barnala', 'Batala', 'Bathinda', 'Faridkot',
      'Fatehgarh Sahib', 'Fazilka', 'Firozpur', 'Gurdaspur', 'Hoshiarpur',
      'Jalandhar', 'Kapurthala', 'Khanna', 'Kharar', 'Ludhiana', 'Malerkotla',
      'Mansa', 'Moga', 'Mohali', 'Muktsar', 'Nawanshahr', 'Pathankot', 'Patiala',
      'Phagwara', 'Rajpura', 'Rupnagar', 'Sangrur', 'Tarn Taran', 'Zirakpur',
    ],
  },
  {
    code: 'RJ',
    name: 'Rajasthan',
    type: 'STATE',
    aliases: ['rj'],
    cities: [
      'Ajmer', 'Alwar', 'Banswara', 'Baran', 'Barmer', 'Beawar', 'Bharatpur',
      'Bhilwara', 'Bhiwadi', 'Bikaner', 'Bundi', 'Chittorgarh', 'Churu', 'Dausa',
      'Dholpur', 'Dungarpur', 'Hanumangarh', 'Jaipur', 'Jaisalmer', 'Jalore',
      'Jhalawar', 'Jhunjhunu', 'Jodhpur', 'Karauli', 'Kishangarh', 'Kota',
      'Nagaur', 'Pali', 'Pratapgarh', 'Rajsamand', 'Sawai Madhopur', 'Sikar',
      'Sirohi', 'Sri Ganganagar', 'Tonk', 'Udaipur',
    ],
  },
  {
    code: 'SK',
    name: 'Sikkim',
    type: 'STATE',
    aliases: ['sk'],
    cities: [
      'Gangtok', 'Gyalshing', 'Jorethang', 'Mangan', 'Namchi', 'Naya Bazar',
      'Pakyong', 'Rangpo', 'Singtam', 'Soreng',
    ],
  },
  {
    code: 'TN',
    name: 'Tamil Nadu',
    type: 'STATE',
    aliases: ['tamilnadu', 'tn'],
    cities: [
      'Ambur', 'Ariyalur', 'Chengalpattu', 'Chennai', 'Coimbatore', 'Cuddalore',
      'Dharmapuri', 'Dindigul', 'Erode', 'Hosur', 'Kallakurichi', 'Kanchipuram',
      'Karaikudi', 'Karur', 'Krishnagiri', 'Kumbakonam', 'Madurai',
      'Mayiladuthurai', 'Nagapattinam', 'Nagercoil', 'Namakkal', 'Neyveli',
      'Ooty', 'Perambalur', 'Pollachi', 'Pudukkottai', 'Rajapalayam',
      'Ramanathapuram', 'Ranipet', 'Salem', 'Sivaganga', 'Sivakasi', 'Tenkasi',
      'Thanjavur', 'Theni', 'Thoothukudi', 'Tiruchirappalli', 'Tirunelveli',
      'Tirupattur', 'Tiruppur', 'Tiruvallur', 'Tiruvannamalai', 'Tiruvarur',
      'Vellore', 'Viluppuram', 'Virudhunagar',
    ],
  },
  {
    code: 'TS',
    name: 'Telangana',
    type: 'STATE',
    aliases: ['ts', 'tg'],
    cities: [
      'Adilabad', 'Bhadradri Kothagudem', 'Bhongir', 'Gadwal', 'Hyderabad',
      'Jagtial', 'Jangaon', 'Jayashankar Bhupalpally', 'Kamareddy', 'Karimnagar',
      'Khammam', 'Komaram Bheem', 'Kothagudem', 'Mahabubabad', 'Mahabubnagar',
      'Mancherial', 'Medak', 'Medchal', 'Miryalaguda', 'Mulugu', 'Nagarkurnool',
      'Nalgonda', 'Narayanpet', 'Nirmal', 'Nizamabad', 'Peddapalli', 'Ramagundam',
      'Sangareddy', 'Secunderabad', 'Siddipet', 'Sircilla', 'Suryapet',
      'Vikarabad', 'Wanaparthy', 'Warangal', 'Zaheerabad',
    ],
  },
  {
    code: 'TR',
    name: 'Tripura',
    type: 'STATE',
    aliases: ['tr'],
    cities: [
      'Agartala', 'Ambassa', 'Belonia', 'Bishramganj', 'Dharmanagar',
      'Kailashahar', 'Khowai', 'Kumarghat', 'Ranirbazar', 'Sabroom', 'Sonamura',
      'Teliamura', 'Udaipur',
    ],
  },
  {
    code: 'UP',
    name: 'Uttar Pradesh',
    type: 'STATE',
    aliases: ['up'],
    cities: [
      'Agra', 'Aligarh', 'Ambedkar Nagar', 'Amethi', 'Amroha', 'Auraiya',
      'Ayodhya', 'Azamgarh', 'Baghpat', 'Bahraich', 'Ballia', 'Balrampur',
      'Banda', 'Barabanki', 'Bareilly', 'Basti', 'Bhadohi', 'Bijnor', 'Budaun',
      'Bulandshahr', 'Chandauli', 'Chitrakoot', 'Deoria', 'Etah', 'Etawah',
      'Farrukhabad', 'Fatehpur', 'Firozabad', 'Ghaziabad', 'Ghazipur', 'Gonda',
      'Gorakhpur', 'Greater Noida', 'Hamirpur', 'Hapur', 'Hardoi', 'Hathras',
      'Jalaun', 'Jaunpur', 'Jhansi', 'Kannauj', 'Kanpur', 'Kasganj', 'Kaushambi',
      'Kushinagar', 'Lakhimpur Kheri', 'Lalitpur', 'Lucknow', 'Maharajganj',
      'Mahoba', 'Mainpuri', 'Mathura', 'Mau', 'Meerut', 'Mirzapur', 'Moradabad',
      'Muzaffarnagar', 'Noida', 'Pilibhit', 'Pratapgarh', 'Prayagraj', 'Raebareli',
      'Rampur', 'Saharanpur', 'Sambhal', 'Sant Kabir Nagar', 'Shahjahanpur',
      'Shamli', 'Shravasti', 'Siddharthnagar', 'Sitapur', 'Sonbhadra', 'Sultanpur',
      'Unnao', 'Varanasi',
    ],
  },
  {
    code: 'UK',
    name: 'Uttarakhand',
    type: 'STATE',
    aliases: ['uttaranchal', 'uk', 'ut'],
    cities: [
      'Almora', 'Bageshwar', 'Chamoli', 'Champawat', 'Dehradun', 'Gopeshwar',
      'Haldwani', 'Haridwar', 'Kashipur', 'Kotdwar', 'Mussoorie', 'Nainital',
      'New Tehri', 'Pauri', 'Pithoragarh', 'Ramnagar', 'Rishikesh', 'Roorkee',
      'Rudraprayag', 'Rudrapur', 'Srinagar', 'Uttarkashi',
    ],
  },
  {
    code: 'WB',
    name: 'West Bengal',
    type: 'STATE',
    aliases: ['wb'],
    cities: [
      'Alipurduar', 'Asansol', 'Baharampur', 'Balurghat', 'Bankura', 'Barasat',
      'Bardhaman', 'Barrackpore', 'Basirhat', 'Chinsurah', 'Cooch Behar',
      'Darjeeling', 'Durgapur', 'English Bazar', 'Haldia', 'Howrah', 'Jalpaiguri',
      'Jhargram', 'Kalimpong', 'Kalyani', 'Kharagpur', 'Kolkata', 'Krishnanagar',
      'Malda', 'Medinipur', 'Purulia', 'Raiganj', 'Raniganj', 'Salt Lake',
      'Serampore', 'Siliguri', 'Suri', 'Tamluk',
    ],
  },

  // ==================== 8 UNION TERRITORIES ====================
  {
    code: 'AN',
    name: 'Andaman and Nicobar Islands',
    type: 'UT',
    aliases: ['andaman & nicobar islands', 'andaman and nicobar', 'an'],
    cities: [
      'Bambooflat', 'Car Nicobar', 'Diglipur', 'Garacharma', 'Mayabunder',
      'Port Blair', 'Rangat', 'Sri Vijaya Puram',
    ],
  },
  {
    code: 'CH',
    name: 'Chandigarh',
    type: 'UT',
    aliases: ['ch'],
    cities: ['Chandigarh', 'Manimajra'],
  },
  {
    code: 'DN',
    name: 'Dadra and Nagar Haveli and Daman and Diu',
    type: 'UT',
    aliases: [
      'dadra & nagar haveli and daman & diu',
      'dadra and nagar haveli',
      'daman and diu',
      'dn',
      'dd',
    ],
    cities: ['Amli', 'Daman', 'Diu', 'Khanvel', 'Naroli', 'Silvassa'],
  },
  {
    code: 'DL',
    name: 'Delhi',
    type: 'UT',
    aliases: ['new delhi', 'nct of delhi', 'national capital territory of delhi', 'dl'],
    cities: [
      'Central Delhi', 'Delhi', 'Dwarka', 'East Delhi', 'New Delhi',
      'North Delhi', 'North East Delhi', 'North West Delhi', 'Rohini',
      'Shahdara', 'South Delhi', 'South East Delhi', 'South West Delhi',
      'West Delhi',
    ],
  },
  {
    code: 'JK',
    name: 'Jammu and Kashmir',
    type: 'UT',
    aliases: ['jammu & kashmir', 'jk'],
    cities: [
      'Anantnag', 'Bandipora', 'Baramulla', 'Budgam', 'Doda', 'Ganderbal',
      'Jammu', 'Kathua', 'Kishtwar', 'Kulgam', 'Kupwara', 'Poonch', 'Pulwama',
      'Rajouri', 'Ramban', 'Reasi', 'Samba', 'Shopian', 'Sopore', 'Srinagar',
      'Udhampur',
    ],
  },
  {
    code: 'LA',
    name: 'Ladakh',
    type: 'UT',
    aliases: ['la'],
    cities: ['Drass', 'Kargil', 'Leh', 'Nubra', 'Padum', 'Zanskar'],
  },
  {
    code: 'LD',
    name: 'Lakshadweep',
    type: 'UT',
    aliases: ['ld'],
    cities: ['Agatti', 'Amini', 'Andrott', 'Kalpeni', 'Kavaratti', 'Minicoy'],
  },
  {
    code: 'PY',
    name: 'Puducherry',
    type: 'UT',
    aliases: ['pondicherry', 'py'],
    cities: ['Karaikal', 'Mahe', 'Oulgaret', 'Puducherry', 'Yanam'],
  },
]);

export interface IndianLocationCatalogEntry {
  code: string;
  name: string;
  type: IndianRegionType;
  aliases?: string[];
  cities: string[];
}

export type IndianStateLocation = IndianLocationCatalogEntry;

function normalizeLookupKey(raw: string | undefined | null): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

const STATE_BY_EXACT_NAME = new Map<string, IndianStateDefinition>();
const STATE_BY_CODE = new Map<string, IndianStateDefinition>();
const STATE_BY_ALIAS = new Map<string, IndianStateDefinition>();

for (const st of INDIAN_STATES_AND_UTS) {
  STATE_BY_EXACT_NAME.set(normalizeLookupKey(st.name), st);
  STATE_BY_CODE.set(st.code.toUpperCase(), st);
  STATE_BY_ALIAS.set(normalizeLookupKey(st.name), st);
  STATE_BY_ALIAS.set(st.code.toLowerCase(), st);
  for (const alias of st.aliases) {
    STATE_BY_ALIAS.set(normalizeLookupKey(alias), st);
  }
}

/**
 * Strictly resolves an official Indian State or Union Territory by its official name
 * (case-insensitive, trimmed). Does NOT accept arbitrary text.
 */
export function findIndianStateByExactName(
  rawState: string | undefined | null
): IndianStateDefinition | null {
  const key = normalizeLookupKey(rawState);
  if (!key) return null;
  return STATE_BY_EXACT_NAME.get(key) ?? null;
}

/**
 * Resolves an Indian State or UT by official name, 2-letter code, or recognised alias.
 * Useful for backward-compatible reading of legacy records and Gym ID code lookups.
 */
export function findIndianStateByNameOrAlias(
  rawState: string | undefined | null
): IndianStateDefinition | null {
  const key = normalizeLookupKey(rawState);
  if (!key) return null;
  const direct = STATE_BY_ALIAS.get(key);
  if (direct) return direct;
  const compact = key.replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
  return compact ? (STATE_BY_ALIAS.get(compact) ?? null) : null;
}

export function findIndianStateByCode(
  code: string | undefined | null
): IndianStateDefinition | null {
  const clean = String(code ?? '').trim().toUpperCase();
  if (!clean) return null;
  return STATE_BY_CODE.get(clean) ?? null;
}

/**
 * Returns the full structured catalog of all 28 Indian States and 8 UTs with
 * any controlled Admin-added cities merged and sorted alphabetically per state.
 */
export function getIndianLocationCatalog(
  extraCitiesByStateCode?: Readonly<Record<string, readonly string[]>>
): IndianLocationCatalogEntry[] {
  return INDIAN_STATES_AND_UTS.map((st) => {
    const extras = extraCitiesByStateCode?.[st.code] ?? [];
    const mergedMap = new Map<string, string>();
    for (const c of st.cities) {
      mergedMap.set(normalizeLookupKey(c), c);
    }
    for (const c of extras) {
      const clean = String(c ?? '').trim().replace(/\s+/g, ' ');
      if (clean && !mergedMap.has(normalizeLookupKey(clean))) {
        mergedMap.set(normalizeLookupKey(clean), clean);
      }
    }
    return {
      code: st.code,
      name: st.name,
      type: st.type,
      aliases: [...st.aliases],
      cities: Array.from(mergedMap.values()).sort((a, b) => a.localeCompare(b)),
    };
  });
}

/**
 * Returns the sorted valid city list strictly for the given Indian State/UT.
 */
export function getCitiesForIndianState(
  rawState: string | undefined | null,
  extraCitiesByStateCode?: Readonly<Record<string, readonly string[]>>
): string[] {
  const matched = findIndianStateByExactName(rawState);
  if (!matched) return [];
  const extras = extraCitiesByStateCode?.[matched.code] ?? [];
  const merged = new Map<string, string>();
  for (const c of matched.cities) {
    merged.set(normalizeLookupKey(c), c);
  }
  for (const c of extras) {
    const clean = String(c ?? '').trim().replace(/\s+/g, ' ');
    if (clean && !merged.has(normalizeLookupKey(clean))) {
      merged.set(normalizeLookupKey(clean), clean);
    }
  }
  return Array.from(merged.values()).sort((a, b) => a.localeCompare(b));
}

/**
 * Validates a State + City pair strictly against the official Indian dataset
 * (plus any Super Admin-approved catalog additions).
 * Never trusts client-submitted state codes — always derives `stateCode` from
 * the validated official State/UT record.
 */
export function validateIndianStateAndCity(params: {
  state: string | undefined | null;
  city: string | undefined | null;
  extraCitiesByStateCode?: Readonly<Record<string, readonly string[]>>;
}): {
  valid: boolean;
  canonicalState: string;
  stateCode: string;
  canonicalCity: string;
  stateError?: string;
  cityError?: string;
} {
  const rawState = String(params.state ?? '').trim();
  const rawCity = String(params.city ?? '').trim();

  if (!rawState) {
    return {
      valid: false,
      canonicalState: '',
      stateCode: '',
      canonicalCity: '',
      stateError: 'Select a valid Indian State or Union Territory.',
      cityError: !rawCity ? 'Select a valid city after choosing a state.' : undefined,
    };
  }

  const matchedState = findIndianStateByExactName(rawState);
  if (!matchedState) {
    return {
      valid: false,
      canonicalState: '',
      stateCode: '',
      canonicalCity: '',
      stateError: 'Select an official Indian State or Union Territory from the list.',
      cityError: !rawCity ? 'Select a valid city after choosing a state.' : undefined,
    };
  }

  if (!rawCity) {
    return {
      valid: false,
      canonicalState: matchedState.name,
      stateCode: matchedState.code,
      canonicalCity: '',
      cityError: `Select a valid city in ${matchedState.name}.`,
    };
  }

  const allowedCities = getCitiesForIndianState(
    matchedState.name,
    params.extraCitiesByStateCode
  );
  const cityLookup = normalizeLookupKey(rawCity);
  const matchedCity = allowedCities.find(
    (c) => normalizeLookupKey(c) === cityLookup
  );

  if (!matchedCity) {
    return {
      valid: false,
      canonicalState: matchedState.name,
      stateCode: matchedState.code,
      canonicalCity: '',
      cityError: `"${rawCity}" is not a recognised city in ${matchedState.name}. Select a valid city from the dropdown.`,
    };
  }

  return {
    valid: true,
    canonicalState: matchedState.name,
    stateCode: matchedState.code,
    canonicalCity: matchedCity,
  };
}

/**
 * Validates a new city name submitted by a Super Admin through the controlled
 * catalog-extension endpoint (blocks HTML/script chars, digits, and junk strings).
 */
export function validateCatalogCityName(
  rawCity: string | undefined | null
): { valid: boolean; normalized: string; error?: string } {
  const cleaned = String(rawCity ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (cleaned.length < 2 || cleaned.length > 80) {
    return {
      valid: false,
      normalized: '',
      error: 'City name must be between 2 and 80 characters.',
    };
  }
  if (!/^[A-Za-z][A-Za-z\s.'-]{0,78}[A-Za-z]$/.test(cleaned)) {
    return {
      valid: false,
      normalized: '',
      error:
        'City name may contain only letters, spaces, hyphens, periods, or apostrophes.',
    };
  }
  return { valid: true, normalized: cleaned };
}
