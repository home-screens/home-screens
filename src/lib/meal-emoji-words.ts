import { FOOD_EMOJIS } from './meal-constants';

/**
 * Words a family might type to find each food emoji in the editor's meal
 * form, in the languages Home Screens ships. One list for every language, as the
 * Mealie category words in `meal-dish-rules.ts` are: "kaas" finds the cheese
 * whatever language the editor is in, and so does "cheese".
 */
const EMOJI_WORDS: Record<string, string> = {
  '🍳': 'eggs fried breakfast spiegelei ei frühstück œuf oeuf petit-déjeuner huevo desayuno gebakken ontbijt ovo café da manhã æg morgenmad uova fritte colazione ägg stekt frukost egg speilegg jajka sadzone śniadanie',
  '🥞': 'pancakes breakfast pfannkuchen frühstück crêpes tortitas panqueques pannenkoeken ontbijt panquecas pandekager morgenmad pancake frittelle colazione pannkakor frukost pannekaker naleśniki placki śniadanie',
  '🧇': 'waffle breakfast waffel gaufre gofre wafel vaffel cialda våffla vaffel gofr gofry',
  '🥣': 'cereal oatmeal porridge breakfast bowl müsli haferbrei schüssel céréales bol cereales avena kom havermout pap aveia tigela grød havregryn skål cereali porridge ciotola colazione flingor gröt skål frokostblanding grøt płatki owsianka miska',
  '🥗': 'salad healthy vegetables salat gesund gemüse salade légumes ensalada verduras sla groente salada legumes grøntsager insalata verdure sallad grönsaker salat grønnsaker sałatka warzywa',
  '🥪': 'sandwich lunch belegtes brot mittagessen déjeuner bocadillo almuerzo boterham broodje sanduíche almoço frokost panino tramezzino pranzo smörgås macka lunch smørbrød matpakke lunsj kanapka obiad',
  '🌮': 'taco mexican mexikanisch mexicain mexicano mexicaans mexicansk messicano mexikansk meksikansk meksykański',
  '🌯': 'burrito wrap mexican mexikanisch mexicain mexicano mexicaans mexicansk messicano mexikansk meksikansk meksykański',
  '🍕': 'pizza italian italienisch italien italiano italiaans italiana italiensk italiana italiensk włoska',
  '🍔': 'burger hamburger hamburguesa hambúrguer hamburgare',
  '🍝': 'pasta spaghetti italian nudeln italienisch pâtes italien espaguetis italiano italiaans macarrão massa italiana italiensk spaghetti italiano italiensk makaron włoski',
  '🍜': 'noodles ramen soup asian nudeln suppe asiatisch nouilles soupe asiatique fideos sopa asiático noedels soep aziatisch macarrão nudler asiatisk zuppa asiatico nudlar soppa asiatisk nudler suppe makaron zupa azjatycki',
  '🍲': 'stew soup pot eintopf suppe topf ragoût soupe marmite guiso estofado sopa olla stoofpot soep pan ensopado panela gryderet gryde stufato zuppa minestra pentola gryta soppa lapskaus suppe gulasz zupa garnek',
  '🥘': 'curry casserole pan paella auflauf pfanne gratin poêle cazuela sartén ovenschotel caçarola frigideira pande sformato padella gratäng panna gryte panne zapiekanka patelnia',
  '🍛': 'curry rice indian reis indisch riz indien arroz indio rijst indiaas indiano karry ris indisk riso indiano ris indisk karri ryż indyjski',
  '🍣': 'sushi japanese fish japanisch fisch japonais poisson japonés pescado japans vis japonês peixe japansk fisk giapponese pesce japansk fisk japoński ryba',
  '🍱': 'bento japanese box lunchbox japanisch japonais boîte japonés caja japans japonês marmita japansk madkasse giapponese japansk matlåda matboks japoński pudełko',
  '🥩': 'steak meat beef fleisch rind viande bœuf boeuf carne filete ternera vlees biefstuk rund bife bøf kød oksekød bistecca carne manzo biff kött nötkött kjøtt storfe stek mięso wołowina',
  '🍗': 'chicken poultry drumstick hähnchen huhn geflügel poulet volaille pollo kip frango kylling pollo kyckling kylling kurczak drób',
  '🐟': 'fish seafood fisch meeresfrüchte poisson fruits de mer pescado marisco vis zeevruchten peixe frutos do mar fisk skaldyr pesce frutti di mare fisk skaldjur sjømat ryba owoce morza',
  '🥦': 'broccoli vegetable green brokkoli gemüse brocoli légume brócoli verdura groente brócolis legume grøntsag broccoli verdura grönsak brokkoli grønnsak brokuł warzywo',
  '🥕': 'carrot vegetable karotte möhre gemüse carotte légume zanahoria verdura wortel groente cenoura legume gulerod grøntsag carota verdura morot grönsak gulrot grønnsak marchew warzywo',
  '🌽': 'corn vegetable mais gemüse maïs légume maíz verdura groente milho legume majs grøntsag mais verdura majs grönsak grønnsak kukurydza warzywo',
  '🥑': 'avocado guacamole avocat aguacate abacate avokado awokado',
  '🍅': 'tomato vegetable tomate gemüse légume verdura tomaat groente legume tomat grøntsag pomodoro verdura tomat grönsak grønnsak pomidor warzywo',
  '🫑': 'pepper vegetable bell pepper paprika gemüse poivron légume pimiento verdura groente pimentão legume peberfrugt grøntsag peperone verdura paprika grönsak grønnsak papryka warzywo',
  '🧀': 'cheese dairy käse milchprodukt fromage queso lácteo kaas zuivel queijo laticínio ost mejeri formaggio latticini ost mejeri meieri ser nabiał',
  '🥚': 'egg breakfast ei frühstück œuf oeuf huevo desayuno ontbijt ovo æg morgenmad uovo colazione ägg frukost egg frokost jajko śniadanie',
  '🍞': 'bread toast bakery brot bäckerei pain boulangerie pan tostada panadería brood bakkerij pão torrada padaria brød bageri pane toast panetteria bröd rostat bageri brød bakeri chleb tost piekarnia',
  '🥐': 'croissant pastry bakery breakfast gebäck bäckerei frühstück viennoiserie boulangerie cruasán bollería gebak bakkerij folhado padaria bagværk bageri cornetto brioche colazione bakverk bageri frukost bakst bakeri rogalik wypieki piekarnia śniadanie',
  '🍰': 'cake dessert kuchen torte nachtisch gâteau tarta pastel postre taart toetje bolo sobremesa kage torta dolce tårta efterrätt kake ciasto tort deser',
  '🧁': 'cupcake muffin dessert nachtisch magdalena postre toetje sobremesa dolce efterrätt muffins babeczka deser',
  '🍪': 'cookie biscuit dessert snack keks plätzchen galleta koekje biscoito bolacha småkage biscotto dolce kaka småkaka kjeks ciastko ciasteczko',
  '🍩': 'donut doughnut dessert krapfen beignet rosquilla dona rosquinha ciambella munk smultring pączek',
  '🍫': 'chocolate dessert candy schokolade süßigkeit chocolat bonbon dulce chocolade snoep doce chokolade slik cioccolato dolce caramella choklad godis sjokolade godteri czekolada słodycze',
  '🥤': 'drink soda smoothie beverage getränk limonade boisson bebida refresco drankje frisdrank refrigerante drik sodavand bibita bevanda dryck läsk drikke brus napój',
  '☕': 'coffee drink beverage hot kaffee getränk heiß café boisson chaud bebida caliente koffie drankje quente kaffe drik varm caffè bevanda caldo kaffe dryck varm drikke kawa napój gorący',
  '🍵': 'tea drink beverage hot tee getränk thé boisson té bebida thee drankje chá te drik tè bevanda te dryck drikke herbata napój',
  '🧃': 'juice drink beverage saft getränk jus boisson zumo jugo bebida sap drankje suco drik succo bevanda juice dryck drikke sok napój',
  '🥛': 'milk drink dairy beverage milch getränk lait boisson leche bebida melk drankje leite mælk drik latte bevanda mjölk dryck melk drikke mleko napój',
  '🥧': 'pie dessert tart kuchen nachtisch tarte tarta pastel postre taart toetje torta sobremesa tærte crostata dolce paj efterrätt pai tarta deser',
  '🍿': 'popcorn snack pop-corn palomitas pipoca popcorn prażona kukurydza',
  '🥜': 'peanuts nuts snack erdnüsse nüsse cacahuètes noix cacahuetes frutos secos pinda noten amendoim nozes jordnødder nødder arachidi noci jordnötter nötter peanøtter nøtter orzeszki orzechy',
  '🫘': 'beans legumes bohnen hülsenfrüchte haricots légumineuses frijoles alubias judías legumbres bonen peulvruchten feijão bønner fagioli legumi bönor baljväxter bønner belgfrukter fasola strączki',
  '🍓': 'strawberry fruit berry erdbeere obst beere fraise fresa fruta aardbei morango jordbær frugt bær fragola frutta jordgubbe frukt bär jordbær truskawka owoc',
  '🍌': 'banana fruit banane obst plátano fruta banaan banan frugt frutta banan frukt owoc',
  '🍎': 'apple fruit apfel obst pomme manzana fruta appel maçã æble frugt mela frutta äpple frukt eple jabłko owoc',
  '🥝': 'kiwi fruit obst fruta frugt frutta frukt kiwi owoc',
};

/**
 * The food emoji the typed words name, in the grid's own order; every emoji
 * while nothing is typed.
 */
export function searchFoodEmojis(query: string): string[] {
  const q = query.trim().toLowerCase();
  const all = FOOD_EMOJIS as readonly string[];
  if (!q) return [...all];
  return all.filter((emoji) => EMOJI_WORDS[emoji]?.includes(q));
}

/** Every emoji in the grid has words; for the test. */
export const FOOD_EMOJI_WORDS: Readonly<Record<string, string>> = EMOJI_WORDS;
