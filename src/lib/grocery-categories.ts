/**
 * Guessing which aisle a typed-in ingredient belongs to.
 *
 * The shopping list groups by aisle, but the category is a fourth control on a
 * form row that already takes three taps, so a hurried parent never sets it and
 * every item landed under one OTHER heading: a flat list with a pointless
 * header on it.
 *
 * Keywords for every shipped language sit in one table rather than behind a
 * locale parameter. A household types in its own language whatever the
 * interface is set to, the lists barely collide, and it keeps the four callers
 * of `generateGroceryList` (including the API route) free of a locale they
 * would otherwise have to thread through.
 *
 * Matching rules, which the keyword lengths below assume:
 *  - a keyword of four characters or fewer matches only as a whole word, or
 *    as that word with an "s" on the end, so "corn" does not claim
 *    "cornflour" and French "ail" does not claim "cocktail", while "egg"
 *    still finds "eggs" and "lime" finds "limes". A short word whose plural
 *    is not a plain "s" ("chou", "choux") carries its plural as a keyword of
 *    its own;
 *  - a longer keyword also matches inside a word, which is what German, Dutch,
 *    Danish, Swedish and Norwegian compounds need ("Hähnchenbrust",
 *    "kikkererwten", "vispgrädde");
 *  - the longest matching keyword wins, so "orange juice" is a drink while
 *    "orange" alone is fruit, and "watermelon" is fruit rather than water.
 *
 * A guess is only ever used when the ingredient carries no category of its own,
 * and the row's own select still overrides it.
 */

export type GroceryCategory =
  | 'produce' | 'meat' | 'dairy' | 'bakery' | 'pantry' | 'frozen' | 'beverages';

/** Keywords per aisle, across every shipped language. */
export const GROCERY_KEYWORDS: Record<GroceryCategory, readonly string[]> = {
  produce: [
    // en
    'apple', 'banana', 'berries', 'blueberr', 'strawberr', 'raspberr', 'lettuce',
    'spinach', 'kale', 'tomato', 'potato', 'onion', 'garlic', 'carrot', 'celery',
    'bell pepper', 'peppers', 'broccoli', 'cucumber', 'mushroom', 'avocado',
    'lemon', 'lime', 'orange', 'grape', 'salad', 'parsley', 'cilantro', 'basil',
    'zucchini', 'squash', 'corn', 'peas', 'green bean', 'cabbage', 'cauliflower',
    'ginger', 'watermelon', 'melon', 'pear', 'peach', 'plum', 'cherry', 'mango',
    // de
    'apfel', 'äpfel', 'banane', 'beeren', 'erdbeer', 'blaubeer', 'kartoffel',
    'zwiebel', 'knoblauch', 'karotte', 'möhre', 'sellerie', 'paprika', 'gurke',
    'pilz', 'champignon', 'zitrone', 'trauben', 'petersilie', 'basilikum',
    'kürbis', 'mais', 'erbsen', 'kohl', 'blumenkohl', 'ingwer', 'spinat', 'pilze',
    // fr
    'pomme', 'fraise', 'myrtille', 'épinard', 'oignon', 'carotte', 'céleri',
    'poivron', 'concombre', 'avocat',
    'persil', 'courgette', 'courge', 'maïs', 'petits pois', 'chou', 'choux', 'gingembre',
    'salade', 'tomate', 'patate',
    // es
    'manzana', 'plátano', 'fresa', 'arándano', 'lechuga', 'espinaca', 'cebolla',
    'ajo', 'zanahoria', 'apio', 'pimiento', 'brócoli', 'pepino', 'champiñón',
    'aguacate', 'limón', 'naranja', 'uva', 'perejil', 'albahaca', 'calabacín',
    'calabaza', 'guisante', 'jengibre', 'papa',
    // nl
    'appel', 'banaan', 'aardbei', 'bosbes', 'sla', 'spinazie', 'tomaat',
    'aardappel', 'uien', 'knoflook', 'wortel', 'selderij', 'komkommer',
    'citroen', 'sinaasappel', 'druif', 'peterselie', 'pompoen', 'erwt',
    'bloemkool', 'gember', 'erwten',
    // pt
    'maçã', 'morango', 'alface', 'espinafre', 'batata', 'alho', 'cenoura',
    'aipo', 'pimentão', 'brócolis', 'cogumelo', 'abacate', 'limão', 'laranja',
    'salsinha', 'manjericão', 'abobrinha', 'abóbora', 'milho', 'ervilha',
    'repolho', 'couve', 'gengibre',
    // da
    'æble', 'æbler', 'jordbær', 'blåbær', 'løg', 'hvidløg', 'gulerod',
    'peberfrugt', 'agurk', 'appelsin', 'drue', 'druer', 'persille', 'græskar',
    'majs', 'ærter', 'kål', 'ingefær',
    // it
    'mela', 'mele', 'fragol', 'mirtill', 'lattuga', 'insalata', 'spinaci',
    'pomodor', 'patata', 'cipoll', 'aglio', 'carota', 'carote', 'sedano',
    'peperon', 'cetriol', 'funghi', 'limone', 'limoni', 'arancia', 'arance',
    'prezzemolo', 'basilico', 'zucchine', 'zucca', 'piselli', 'cavol',
    'zenzero', 'pesche', 'pera', 'pere', 'anguria', 'ciliegi', 'melanzan',
    'rucola', 'verdur',
    // it: green beans, which hold the tinned "fagioli" in their name
    'fagiolini',
    // it: the plural only, so "succo di albicocca" stays a drink
    'albicocche', 'mandarini', 'clementine', 'finocchi', 'radicchio',
    // sv
    'äpple', 'jordgubb', 'blåbär', 'hallon', 'sallad', 'spenat', 'tomat',
    'potatis', 'lök', 'vitlök', 'rödlök', 'purjolök', 'morot', 'morötter',
    'selleri', 'gurka', 'champinjon', 'citron', 'apelsin', 'vindruv',
    'persilja', 'basilika', 'pumpa', 'ärtor', 'blomkål', 'vitkål', 'ingefära',
    'avokado', 'banan', 'päron', 'plommon', 'persika', 'körsbär', 'dill',
    // nb: "salat" is left to its compounds, or it would take German
    // "Wurstsalat" out of the meat
    'eple', 'epler', 'bringebær', 'isbergsalat', 'hjertesalat', 'salatblanding', 'potet', 'løk', 'hvitløk', 'rødløk',
    'purre', 'gulrot', 'gulrøtter', 'sopp', 'sjampinjong', 'sitron',
    'gresskar', 'erter', 'sukkererter', 'brokkoli', 'pære', 'pærer', 'fersken',
    'plomme', 'kirsebær', 'hodekål', 'rosenkål', 'gressløk', 'rødbete', 'asparges',
    // nb: "kål" and "løk" are too short to be found inside "kålrot" and
    // "gressløk", and a radish holds the pantry's "eddik" (vinegar)
    'kålrot', 'reddik',
    // pl
    'jabłk', 'truskawk', 'borówk', 'maliny', 'sałat', 'szpinak', 'pomidor',
    'ziemniak', 'cebul', 'czosnek', 'marchew', 'seler', 'papryk', 'ogórek',
    'ogórki', 'pieczark', 'grzyby', 'cytryn', 'pomarańcz', 'winogron',
    'pietruszk', 'bazylia', 'cukini', 'dynia', 'groszek', 'kapust',
    'kalafior', 'imbir', 'gruszk', 'śliwk', 'brokuł', 'koperek', 'burak',
    'awokado', 'arbuz', 'wiśni', 'brzoskwini', 'rzodkiewk', 'owoce',
    'szczypior',
  ],
  meat: [
    // en
    'beef', 'chicken', 'pork', 'bacon', 'sausage', 'turkey', 'ham', 'steak',
    'mince', 'lamb', 'salmon', 'shrimp', 'prawn', 'tuna', 'cod', 'fish',
    'meatball', 'chorizo', 'ribs', 'brisket',
    // de
    'rindfleisch', 'hähnchen', 'hühnchen', 'hühner', 'schwein', 'speck', 'wurst', 'pute',
    'schinken', 'hackfleisch', 'lamm', 'lachs', 'garnele', 'thunfisch', 'fisch',
    'frikadelle',
    // fr
    'boeuf', 'bœuf', 'poulet', 'porc', 'lardon', 'saucisse', 'dinde', 'jambon',
    'haché', 'agneau', 'saumon', 'crevette', 'thon', 'poisson',
    // es
    'ternera', 'pollo', 'cerdo', 'tocino', 'salchicha', 'pavo', 'jamón',
    'filete', 'picada', 'cordero', 'salmón', 'gamba', 'atún', 'pescado', 'carne',
    // nl
    'rundvlees', 'kip', 'varken', 'spek', 'worst', 'kalkoen', 'biefstuk',
    'gehakt', 'zalm', 'garnaal', 'tonijn',
    // pt
    'frango', 'porco', 'linguiça', 'peru', 'presunto', 'bife', 'moída',
    'camarão', 'peixe',
    // da
    'oksekød', 'kylling', 'svinekød', 'pølse', 'kalkun', 'skinke', 'bøf',
    'hakket', 'laks', 'rejer', 'tunfisk',
    // it
    'manzo', 'maiale', 'pancetta', 'salsiccia', 'tacchino', 'prosciutto',
    'bistecca', 'agnello', 'vitello', 'gamber', 'tonno', 'pesce', 'merluzzo',
    'polpett', 'salame', 'mortadella', 'cotolett', 'bresaola', 'affettati',
    'vongole', 'cozze', 'würstel',
    // sv
    'kött', 'nötkött', 'köttfärs', 'nötfärs', 'blandfärs', 'färs', 'fläsk',
    'kyckling', 'korv', 'falukorv', 'grillkorv', 'prinskorv', 'kalkon',
    'skinka', 'biff', 'lax', 'laxfilé', 'räkor', 'tonfisk', 'fisk', 'torsk',
    'sill', 'salami',
    // Meatballs and fish balls, which the bakery's "bullar" and "boller"
    // (buns) would otherwise claim: sv, nb, da.
    'köttbull', 'fiskbull', 'kjøttboller', 'fiskeboller', 'kødboller',
    // nb
    'kjøtt', 'karbonadedeig', 'svine', 'reker', 'makrell', 'ørret', 'sild',
    'leverpostei', 'fiskekake', 'lam', 'lammelår', 'kotelett', 'karbonade',
    'medister', 'servelat', 'fiskepudding',
    // pl
    'wołowin', 'kurczak', 'wieprzowin', 'boczek', 'kiełbas', 'indyk', 'szynk',
    'mięso', 'mielone', 'łosoś', 'krewetk', 'tuńczyk', 'ryba', 'ryby', 'dorsz',
    'śledź', 'śledzie', 'parówk', 'schab', 'kotlet', 'filet', 'wędlin',
    'kabanos', 'karkówk',
  ],
  dairy: [
    // en
    'milk', 'cheese', 'cheddar', 'mozzarella', 'parmesan', 'yogurt', 'yoghurt',
    'butter', 'cream', 'egg', 'feta', 'ricotta',
    // de
    'milch', 'käse', 'joghurt', 'sahne', 'quark', 'eier', 'schmand',
    // fr
    'lait', 'fromage', 'yaourt', 'beurre', 'crème', 'oeuf', 'œuf',
    // es
    'leche', 'queso', 'yogur', 'mantequilla', 'nata', 'huevo',
    // nl
    'melk', 'kaas', 'boter', 'eieren', 'kwark', 'slagroom',
    // pt
    'leite', 'queijo', 'iogurte', 'manteiga', 'requeijão', 'ovos', 'ovo',
    // da
    'mælk', 'ost', 'smør', 'fløde', 'skyr', 'æg',
    // it
    'latte', 'formaggi', 'burro', 'panna', 'uova', 'uovo', 'mascarpone',
    'parmigiano', 'grana padano', 'pecorino', 'gorgonzola', 'stracchino',
    'scamorza',
    // it: longer than the fruit in "yogurt alla fragola"
    'yogurt al',
    // sv: "ost" is Danish above
    'mjölk', 'smör', 'grädde', 'gräddfil', 'ägg', 'kvarg', 'keso', 'färskost',
    'fraiche', 'margarin',
    // nb: "melk", "ost", "smør", "egg" and "skyr" are above
    'lettmelk', 'helmelk', 'fløte', 'rømme', 'kesam', 'kremost', 'brunost',
    'gulost', 'hvitost', 'smøreost', 'norvegia', 'jarlsberg', 'skummetmelk',
    'kulturmelk',
    // pl
    'mleko', 'ser', 'serek', 'twaróg', 'twarożek', 'masło', 'śmietan',
    'jajka', 'jajko', 'jaja', 'jogurt', 'kefir', 'maślank', 'margaryn',
    // pl: longer than the fruit that flavours them
    'jogurt truskawkowy', 'jogurt brzoskwiniowy', 'serek truskawkowy',
  ],
  bakery: [
    // en
    'bread', 'roll', 'bun', 'baguette', 'tortilla', 'pita', 'bagel',
    'croissant', 'naan', 'wrap',
    // de
    'brot', 'brötchen', 'semmel', 'toast',
    // fr
    'pain', 'brioche',
    // es
    'barra de pan', 'bollo',
    // nl
    'brood', 'broodje', 'stokbrood', 'beschuit',
    // pt
    'pão', 'pães', 'baguete', 'torrada',
    // da
    'rundstykke', 'knækbrød', 'flutes',
    // it
    'pane', 'panini', 'panino', 'focaccia', 'grissini', 'ciabatta', 'piadin',
    'pancarrè', 'fette biscottate', 'cornetti',
    // sv
    'bröd', 'knäckebröd', 'korvbröd', 'hamburgerbröd', 'tunnbröd', 'rostbröd',
    'vitlöksbröd', 'frall', 'bullar', 'kanelbull',
    // nb
    'brød', 'knekkebrød', 'grovbrød', 'pølsebrød', 'hamburgerbrød', 'polarbrød', 'loff',
    'lompe', 'lefse', 'boller', 'flatbrød', 'kneippbrød', 'skolebrød', 'wienerbrød',
    // pl
    'chleb', 'bułka', 'bułki', 'bagietk', 'rogal', 'kajzerk', 'drożdżówk', 'pieczywo',
    'chałk',
  ],
  pantry: [
    // en
    'rice', 'pasta', 'spaghetti', 'noodle', 'flour', 'sugar', 'salt', 'oil',
    'vinegar', 'sauce', 'ketchup', 'mustard', 'mayo', 'beans', 'lentil',
    'chickpea', 'stock', 'broth', 'spice', 'cinnamon', 'oats', 'cereal',
    'honey', 'peanut butter', 'jam', 'coconut milk', 'soy sauce',
    'tomato paste', 'breadcrumb', 'baking powder', 'yeast', 'chocolate',
    'almond', 'walnut', 'stock cube',
    // Broth made from meat is a carton or a cube on the shelf. These are longer
    // than the meat word they hold, so they win over it ("chicken" is longer
    // than "broth"; see the matching rules above).
    'chicken broth', 'chicken stock', 'beef broth', 'beef stock',
    // de
    'reis', 'nudel', 'mehl', 'zucker', 'salz', 'essig', 'soße', 'senf',
    'bohnen', 'linsen', 'kichererbsen', 'brühe', 'gewürz', 'zimt',
    'haferflocken', 'müsli', 'honig', 'marmelade', 'schokolade', 'mandeln',
    'rosinen', 'hefe', 'backpulver', 'paniermehl', 'hühnerbrühe', 'hühnchenbrühe',
    'hähnchenbrühe', 'rinderbrühe',
    // fr
    'riz', 'pâtes', 'farine', 'sucre', 'sel', 'huile', 'vinaigre', 'moutarde',
    'haricot', 'lentille', 'pois chiche', 'épice', 'cannelle',
    'flocons', 'céréale', 'miel', 'confiture', 'chocolat', 'amande',
    'levure', 'chapelure',
    // fr, nl, da: "bouillon de poulet", "kippenbouillon", "hønsebouillon"
    'bouillon',
    // es
    'arroz', 'harina', 'azúcar', 'aceite', 'vinagre', 'salsa', 'mostaza',
    'alubia', 'judía', 'lenteja', 'garbanzo', 'caldo', 'especia', 'canela',
    'avena', 'mermelada', 'almendra', 'levadura', 'pan rallado',
    // es, pt: as long as "pollo" or longer than "frango", so name the broth whole
    'caldo de pollo', 'caldo de carne', 'caldo de frango', 'caldo de galinha',
    // nl
    'rijst', 'bloem', 'suiker', 'zout', 'olie', 'azijn', 'saus', 'mosterd',
    'bonen', 'linzen', 'kikkererwt', 'kruiden', 'kaneel',
    'havermout', 'muesli', 'honing', 'chocola', 'amandel', 'rozijn', 'gist',
    'paneermeel',
    // pt
    'macarrão', 'farinha', 'açúcar', 'óleo', 'azeite', 'molho', 'feijão',
    'lentilha', 'grão de bico', 'tempero', 'aveia', 'geleia', 'amêndoa',
    'fermento', 'farinha de rosca',
    // da
    'mel', 'sukker', 'eddike', 'sennep', 'bønner', 'linser',
    'kikærter', 'krydderi', 'kanel', 'havregryn', 'honning', 'chokolade',
    'mandler', 'rosiner', 'gær', 'rasp',
    // it: "senape" is Swedish "senap" below
    'riso', 'farina', 'zucchero', 'sale', 'olio', 'aceto', 'sugo', 'passata',
    'pelati', 'maionese', 'fagioli', 'lenticchi', 'ceci', 'brodo', 'dado',
    'spezie', 'cannella', 'cereali', 'miele', 'marmellat', 'cioccolat',
    'mandorl', 'lievito', 'pangrattato', 'biscott', 'fusilli', 'gnocchi',
    'lasagn', 'tagliatell', 'noci', 'olive',
    // "aglio" (garlic) is inside this pasta's name
    'tagliolini',
    // it: as long as "pollo" and "carne", and "burro" and "latte" are dairy
    'brodo di pollo', 'brodo di carne', 'brodo di manzo', 'burro di arachidi',
    'latte di cocco',
    // it: longer than "pomodor" and "basilico", so the jar and the tin stay on
    // the shelf
    'passata di pomodoro', 'polpa di pomodoro', 'concentrato di pomodoro',
    'salsa di pomodoro', 'sugo di pomodoro', 'sugo al pomodoro',
    'sugo al basilico', 'pomodori pelati',
    // it: "penne" alone is left out, because in Danish, Dutch and Norwegian it
    // is the start of the word for pens. The ways it is usually written are in.
    'penne rigate', 'pennette', 'pesto', 'tortellini', 'ravioli',
    'ravioli ricotta e spinaci', 'nocciol', 'patatine',
    // it: the fruit in the plural is the longer word
    'marmellata di albicocche',
    // sv
    'ris', 'mjöl', 'vetemjöl', 'socker', 'olja', 'olivolja', 'rapsolja',
    'vinäger', 'ättika', 'sås', 'senap', 'majonnäs', 'bönor', 'kikärt',
    'buljong', 'krydd', 'flingor', 'honung', 'sylt', 'jordgubbssylt',
    'hallonsylt', 'choklad', 'mandel', 'russin', 'jäst', 'bakpulver',
    'ströbröd', 'nudlar', 'makaron', 'spagetti', 'nötter', 'tomatpuré',
    'krossade tomater', 'kokosmjölk', 'jordnötssmör',
    // sv: longer than "kyckling" and "tomat", so the stock cube and the jar
    // of sauce stay on the shelf
    'kycklingbuljong', 'tomatsås',
    // nb
    'hvetemel', 'olje', 'olivenolje', 'rapsolje', 'eddik', 'majones',
    'kikerter', 'frokostblanding', 'syltetøy', 'sjokolade', 'gjær',
    'bakepulver', 'griljermel', 'nudler', 'nøtter', 'potetgull', 'potetmel',
    'kokosmelk', 'peanøttsmør', 'bringebærsyltetøy', 'kjeks', 'kakao',
    'grøtris', 'pepperkake',
    // nb: "pepper" alone is left out, or it would file an English "red
    // pepper" with the spices
    'sort pepper', 'svart pepper', 'pepperkorn',
    // nb: longer than "tomat", so the tin and the soup stay on the shelf
    'hermetisk', 'hakkede tomater', 'tomatsuppe',
    // pl
    'ryż', 'mąka', 'cukier', 'sól', 'olej', 'oliwa', 'ocet', 'musztard',
    'majonez', 'fasol', 'soczewic', 'ciecierzyc', 'bulion', 'rosół',
    'przypraw', 'cynamon', 'płatki', 'miód', 'dżem', 'czekolad', 'migdał',
    'rodzynk', 'drożdże', 'proszek do pieczenia', 'bułka tarta', 'kasza',
    'sos', 'koncentrat', 'orzech', 'masło orzechowe', 'mleko kokosowe',
    'dżem truskawkowy', 'herbatnik', 'migdały mielone', 'orzechy mielone',
    // pl: "kukurydza" on a Polish list is nearly always the tin
    'pieprz', 'ciastk', 'ciasteczk', 'kukurydz', 'oliwk', 'przecier', 'powidł',
    // pl: soup, sauce, tins and jam named after what is in them, each longer
    // than the vegetable or fruit it holds
    'zupa', 'zupy', 'zupa pomidorowa', 'zupa pieczarkowa', 'zupa cebulowa',
    'zupa brokułowa', 'zupa kalafiorowa', 'sos pomidorowy',
    'pomidory w puszce', 'dżem wiśniowy', 'dżem śliwkowy',
    'dżem brzoskwiniowy',
  ],
  frozen: [
    'frozen', 'ice cream', 'tiefkühl', 'gefroren', 'surgelé', 'congelé',
    'congelado', 'helado', 'sorvete', 'diepvries', 'bevroren', 'frossen',
    'frostvarer', 'glace',
    // it
    'surgelat', 'congelat', 'gelato',
    // it: longer than the fruit in "gelato al limone" and "gelato alla
    // fragola", and the chocolate one named whole
    'gelato al', 'gelato al cioccolato',
    // it: chips for the oven, which tie with the crisps in the pantry, and the
    // ice cream cone named after the pastry
    'patatine fritte', 'patatine surgelate', 'cornetti gelato',
    // sv: "glass" (ice cream) is left out on its own, because in English it is
    // the thing a window cleaner is for. The ways it is usually written are in.
    'fryst', 'frysta', 'vaniljglass', 'chokladglass', 'glasspinn', 'glasstrut',
    'fiskpinn',
    // nb
    'frosne', 'frysevarer', 'iskrem', 'is', 'fiskepinner', 'vaniljeis',
    'sjokoladeis', 'saftis', 'pinneis',
    // pl
    'mrożon', 'lody', 'frytk',
    // pl: longer than the strawberry, chocolate and cream that flavour them
    'lody truskawkowe', 'lody czekoladowe', 'lody śmietankowe',
  ],
  beverages: [
    // en
    'juice', 'orange juice', 'apple juice', 'coffee', 'tea', 'soda', 'water',
    'wine', 'beer', 'cola', 'lemonade', 'smoothie', 'sparkling water',
    // de
    'saft', 'kaffee', 'limonade', 'wasser', 'wein', 'bier',
    // fr
    'jus', 'café', 'thé', 'eau', 'eaux', 'vin', 'bière',
    // es
    'zumo', 'jugo', 'refresco', 'agua', 'vino', 'cerveza',
    // nl
    'koffie', 'thee', 'wijn', 'frisdrank',
    // pt
    'suco', 'chá', 'refrigerante', 'água', 'vinho',
    // da
    'kaffe', 'sodavand', 'vand', 'øl',
    // it: the fruit is the longer word in "succo d'arancia"
    'succo', 'succhi', 'succo d arancia', 'caffè', 'caffe', 'tè', 'acqua',
    'birra', 'aranciata', 'bibit', 'spumante', 'prosecco', 'spremuta',
    'camomilla',
    // it: the lemon is the longer word in iced tea's name
    'tè al limone',
    // sv: "juice", "saft", "kaffe" and "vin" are above
    'te', 'läsk', 'vatten', 'öl', 'apelsinjuice', 'äpplejuice', 'cider', 'julmust',
    // nb, and da for the juice
    'brus', 'vann', 'mineralvann', 'appelsinjuice',
    // pl
    'sok', 'soki', 'sok pomarańczowy', 'sok jabłkowy', 'kawa', 'herbat',
    'woda', 'wino', 'piwo', 'napój', 'napoje', 'kompot', 'lemoniad',
    'herbata mrożona',
    // pl: the fruit is the longer word in these juices
    'sok z pomarańczy', 'sok pomidorowy', 'sok winogronowy', 'sok wiśniowy',
  ],
};

/** Below this length a keyword only matches as a whole word, or that word plus "s". */
const SUBSTRING_MIN_LENGTH = 5;

interface Candidate { keyword: string; category: GroceryCategory }

/** Every keyword, longest first, so the most specific match wins. */
const CANDIDATES: Candidate[] = Object.entries(GROCERY_KEYWORDS)
  .flatMap(([category, words]) =>
    words.map((keyword) => ({ keyword, category: category as GroceryCategory })))
  .sort((a, b) => b.keyword.length - a.keyword.length);

/** Punctuation and digits out, so "2 lbs chicken-thighs" reads as words. */
function normalize(name: string): string {
  return ` ${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

/**
 * The aisle a typed ingredient most likely belongs to, or null when nothing
 * matches. Never guesses over a category the household set itself.
 */
export function guessGroceryCategory(name: string): GroceryCategory | null {
  const haystack = normalize(name);
  for (const { keyword, category } of CANDIDATES) {
    if (keyword.length >= SUBSTRING_MIN_LENGTH) {
      if (haystack.includes(keyword)) return category;
    } else if (haystack.includes(` ${keyword} `) || haystack.includes(` ${keyword}s `)) {
      return category;
    }
  }
  return null;
}
