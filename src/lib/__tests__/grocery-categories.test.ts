import { describe, it, expect } from 'vitest';
import { guessGroceryCategory, GROCERY_KEYWORDS } from '@/lib/grocery-categories';

describe('guessGroceryCategory', () => {
  it.each([
    // The two the audit watched land under OTHER.
    ['Ground beef', 'meat'],
    ['Cheddar cheese', 'dairy'],
    ['Tomatoes', 'produce'],
    ['Olive oil', 'pantry'],
    ['Sourdough bread', 'bakery'],
    ['Frozen peas', 'frozen'],
    ['Orange juice', 'beverages'],
  ])('reads %s as %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  it('guesses in whatever language the household types', () => {
    expect(guessGroceryCategory('Hähnchenbrust')).toBe('meat');
    expect(guessGroceryCategory('Kikkererwten')).toBe('pantry');
    expect(guessGroceryCategory('Pommes de terre')).toBe('produce');
    expect(guessGroceryCategory('Queijo minas')).toBe('dairy');
    expect(guessGroceryCategory('Hakket oksekød')).toBe('meat');
  });

  it.each([
    ['Pomodori', 'produce'],
    ['Petto di pollo', 'meat'],
    ['Prosciutto cotto', 'meat'],
    ['Uova', 'dairy'],
    ['Pane', 'bakery'],
    ['Olio d\'oliva', 'pantry'],
    ['Verdure surgelate', 'frozen'],
    ['Acqua frizzante', 'beverages'],
  ])('reads Italian %s as %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  it('keeps the Italian words that sit inside other things apart', () => {
    // Butter, and the peanut butter that is a jar on the shelf.
    expect(guessGroceryCategory('Burro')).toBe('dairy');
    expect(guessGroceryCategory('Burro di arachidi')).toBe('pantry');
    // Milk, and the chocolate made with it.
    expect(guessGroceryCategory('Latte')).toBe('dairy');
    expect(guessGroceryCategory('Cioccolato al latte')).toBe('pantry');
    // "aglio" is garlic and also five letters of a pasta.
    expect(guessGroceryCategory('Aglio')).toBe('produce');
    expect(guessGroceryCategory('Tagliolini')).toBe('pantry');
    // The orange is the longer word, and the juice is still a drink.
    expect(guessGroceryCategory('Arance')).toBe('produce');
    expect(guessGroceryCategory('Succo d\'arancia')).toBe('beverages');
    // Peaches and fish are one letter apart.
    expect(guessGroceryCategory('Pesche')).toBe('produce');
    expect(guessGroceryCategory('Pesce')).toBe('meat');
    expect(guessGroceryCategory('Brodo di pollo')).toBe('pantry');
    // Ice cream is frozen; gelatine is not ice cream.
    expect(guessGroceryCategory('Gelato')).toBe('frozen');
    expect(guessGroceryCategory('Gelatina')).not.toBe('frozen');
  });

  it.each([
    ['Albicocche', 'produce'],
    ['Mandarini', 'produce'],
    ['Clementine', 'produce'],
    ['Finocchi', 'produce'],
    ['Radicchio', 'produce'],
    ['Bresaola', 'meat'],
    ['Affettati misti', 'meat'],
    ['Vongole', 'meat'],
    ['Cozze', 'meat'],
    ['Würstel', 'meat'],
    ['Cornetti', 'bakery'],
    ['Penne rigate', 'pantry'],
    ['Pesto alla genovese', 'pantry'],
    ['Tortellini', 'pantry'],
    ['Ravioli ricotta e spinaci', 'pantry'],
    ['Nocciole', 'pantry'],
    ['Patatine', 'pantry'],
  ])('reads the everyday Italian %s as %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  it('keeps the everyday Italian words from taking what sits beside them', () => {
    // Crisps are a bag on the shelf; chips for the oven are in the freezer.
    expect(guessGroceryCategory('Patatine surgelate')).toBe('frozen');
    expect(guessGroceryCategory('Patatine fritte')).toBe('frozen');
    expect(guessGroceryCategory('Cozze surgelate')).toBe('frozen');
    expect(guessGroceryCategory('Cornetti gelato')).toBe('frozen');
    expect(guessGroceryCategory('Gelato alla nocciola')).toBe('frozen');
    // The apricot is the longer word, and the juice and the jam stay where they were.
    expect(guessGroceryCategory('Succo di albicocca')).toBe('beverages');
    expect(guessGroceryCategory('Marmellata di albicocche')).toBe('pantry');
    // Sliced cheese is not cold cuts.
    expect(guessGroceryCategory('Formaggio affettato')).toBe('dairy');
    // Pens in Norwegian, Dutch and Danish begin like the pasta.
    expect(guessGroceryCategory('Penner')).toBeNull();
    expect(guessGroceryCategory('Pennen')).toBeNull();
  });

  it.each([
    ['Morötter', 'produce'],
    ['Kycklingfilé', 'meat'],
    ['Vispgrädde', 'dairy'],
    ['Ost', 'dairy'],
    ['Knäckebröd', 'bakery'],
    ['Havregryn', 'pantry'],
    ['Fiskpinnar', 'frozen'],
    ['Läsk', 'beverages'],
  ])('reads Swedish %s as %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  it('keeps the Swedish words that sit inside other things apart', () => {
    // Flour is the first four letters of milk.
    expect(guessGroceryCategory('Mjöl')).toBe('pantry');
    expect(guessGroceryCategory('Mjölk')).toBe('dairy');
    expect(guessGroceryCategory('Kokosmjölk')).toBe('pantry');
    // "glass" is ice cream in Swedish and a window in English, so only the
    // unmistakable spellings are read.
    expect(guessGroceryCategory('Vaniljglass')).toBe('frozen');
    expect(guessGroceryCategory('Glass cleaner')).toBeNull();
    expect(guessGroceryCategory('Wine glasses')).toBe('beverages');
    // Buns, the meatballs that end the same way, and the crumbs that are not bread.
    expect(guessGroceryCategory('Kanelbullar')).toBe('bakery');
    expect(guessGroceryCategory('Köttbullar')).toBe('meat');
    expect(guessGroceryCategory('Korvbröd')).toBe('bakery');
    expect(guessGroceryCategory('Ströbröd')).toBe('pantry');
    expect(guessGroceryCategory('Apelsiner')).toBe('produce');
    expect(guessGroceryCategory('Apelsinjuice')).toBe('beverages');
  });

  it.each([
    ['Gulrøtter', 'produce'],
    ['Kjøttdeig', 'meat'],
    ['Lettmelk', 'dairy'],
    ['Brunost', 'dairy'],
    ['Brød', 'bakery'],
    ['Syltetøy', 'pantry'],
    ['Frosne erter', 'frozen'],
    ['Brus', 'beverages'],
  ])('reads Norwegian %s as %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  it('keeps the Norwegian words that sit inside other things apart', () => {
    // "is" is ice cream, and two letters of a great many other words.
    expect(guessGroceryCategory('Is')).toBe('frozen');
    expect(guessGroceryCategory('Iskrem')).toBe('frozen');
    expect(guessGroceryCategory('Ris')).toBe('pantry');
    expect(guessGroceryCategory('Biscuits')).not.toBe('frozen');
    expect(guessGroceryCategory('Fisk')).toBe('meat');
    expect(guessGroceryCategory('Whisk')).toBeNull();
    // Buns, the meatballs that end the same way, and the bun a sausage goes in.
    expect(guessGroceryCategory('Boller')).toBe('bakery');
    expect(guessGroceryCategory('Kjøttboller')).toBe('meat');
    expect(guessGroceryCategory('Kødboller')).toBe('meat');
    expect(guessGroceryCategory('Pølsebrød')).toBe('bakery');
    expect(guessGroceryCategory('Poteter')).toBe('produce');
    expect(guessGroceryCategory('Potetgull')).toBe('pantry');
    expect(guessGroceryCategory('Appelsinjuice')).toBe('beverages');
    // A German sausage salad is not lettuce.
    expect(guessGroceryCategory('Wurstsalat')).toBe('meat');
  });

  it.each([
    ['Kjeks', 'pantry'],
    ['Kakao', 'pantry'],
    ['Sort pepper', 'pantry'],
    ['Pepperkorn', 'pantry'],
    ['Lam', 'meat'],
    ['Lammelår', 'meat'],
    ['Koteletter', 'meat'],
    ['Karbonader', 'meat'],
    ['Kålrot', 'produce'],
    ['Gressløk', 'produce'],
    ['Flatbrød', 'bakery'],
    ['Kulturmelk', 'dairy'],
    ['Saftis', 'frozen'],
  ])('reads the Norwegian %s, which a shorter keyword cannot reach, as %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  it('keeps the Norwegian tin, soup and radish out of the wrong aisle', () => {
    // "tomat" is the longer word in a tin of tomatoes and in tomato soup.
    expect(guessGroceryCategory('Tomater')).toBe('produce');
    expect(guessGroceryCategory('Hermetiske tomater')).toBe('pantry');
    expect(guessGroceryCategory('Hakkede tomater')).toBe('pantry');
    expect(guessGroceryCategory('Tomatsuppe')).toBe('pantry');
    // A radish holds the word for vinegar, and green beans the word for dried ones.
    expect(guessGroceryCategory('Reddiker')).toBe('produce');
    expect(guessGroceryCategory('Eddik')).toBe('pantry');
    expect(guessGroceryCategory('Aspargesbønner')).toBe('produce');
    expect(guessGroceryCategory('Bønner')).toBe('pantry');
    // Chocolate ice cream is not a bar of chocolate.
    expect(guessGroceryCategory('Sjokoladeis')).toBe('frozen');
    expect(guessGroceryCategory('Sjokolade')).toBe('pantry');
    // The new words leave the neighbours where they were: cocoa is the same
    // length as German milk, a flame is not a lamb, and "pepper" alone stays
    // unread so an English "red pepper" is not filed with the spices.
    expect(guessGroceryCategory('Kakaomilch')).toBe('dairy');
    expect(guessGroceryCategory('Flammkuchen')).toBeNull();
    expect(guessGroceryCategory('Red pepper')).toBeNull();
    expect(guessGroceryCategory('Bell pepper')).toBe('produce');
    expect(guessGroceryCategory('Saft')).toBe('beverages');
  });

  it.each([
    ['Ziemniaki', 'produce'],
    ['Jabłka', 'produce'],
    ['Pierś z kurczaka', 'meat'],
    ['Kiełbasa', 'meat'],
    ['Jajka', 'dairy'],
    ['Śmietana', 'dairy'],
    ['Bułki', 'bakery'],
    ['Mąka', 'pantry'],
    ['Lody waniliowe', 'frozen'],
    ['Woda mineralna', 'beverages'],
  ])('reads Polish %s as %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  it('keeps the Polish words that sit inside other things apart', () => {
    // "ser" is cheese, and three letters of celery, cheesecake and napkins.
    expect(guessGroceryCategory('Ser żółty')).toBe('dairy');
    expect(guessGroceryCategory('Seler')).toBe('produce');
    expect(guessGroceryCategory('Serwetki')).toBeNull();
    // Butter, and the peanut butter that is a jar on the shelf.
    expect(guessGroceryCategory('Masło')).toBe('dairy');
    expect(guessGroceryCategory('Masło orzechowe')).toBe('pantry');
    // A roll, and the breadcrumbs named after it.
    expect(guessGroceryCategory('Bułka')).toBe('bakery');
    expect(guessGroceryCategory('Bułka tarta')).toBe('pantry');
    // The fruit is the longer word, and the juice is still a drink.
    expect(guessGroceryCategory('Pomarańcze')).toBe('produce');
    expect(guessGroceryCategory('Sok pomarańczowy')).toBe('beverages');
    expect(guessGroceryCategory('Drożdże')).toBe('pantry');
    expect(guessGroceryCategory('Drożdżówka')).toBe('bakery');
  });

  it.each([
    ['Pieprz czarny', 'pantry'],
    ['Frytki', 'frozen'],
    ['Ciastka', 'pantry'],
    ['Ciasteczka owsiane', 'pantry'],
    ['Kukurydza konserwowa', 'pantry'],
    ['Kakao', 'pantry'],
    ['Oliwki zielone', 'pantry'],
    ['Szczypiorek', 'produce'],
    ['Chałka', 'bakery'],
    ['Przecier pomidorowy', 'pantry'],
    ['Powidła śliwkowe', 'pantry'],
  ])('reads the everyday Polish %s as %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  /* The fruit or vegetable is the longer word, and the thing bought is not it. */
  it.each([
    ['Jogurt truskawkowy', 'dairy'],
    ['Jogurt brzoskwiniowy', 'dairy'],
    ['Serek truskawkowy', 'dairy'],
    ['Zupa pomidorowa', 'pantry'],
    ['Zupa pieczarkowa', 'pantry'],
    ['Zupa cebulowa', 'pantry'],
    ['Zupa brokułowa', 'pantry'],
    ['Zupa kalafiorowa', 'pantry'],
    ['Zupa ogórkowa', 'pantry'],
    ['Sos pomidorowy', 'pantry'],
    ['Pomidory w puszce', 'pantry'],
    ['Dżem wiśniowy', 'pantry'],
    ['Dżem śliwkowy', 'pantry'],
    ['Dżem brzoskwiniowy', 'pantry'],
    ['Sok z pomarańczy', 'beverages'],
    ['Sok pomidorowy', 'beverages'],
    ['Sok winogronowy', 'beverages'],
    ['Sok wiśniowy', 'beverages'],
    ['Lody truskawkowe', 'frozen'],
    ['Lody czekoladowe', 'frozen'],
    ['Lody śmietankowe', 'frozen'],
    ['Mrożone frytki', 'frozen'],
  ])('files the flavoured Polish %s under %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  it('leaves the Polish fruit and vegetables where they were', () => {
    expect(guessGroceryCategory('Truskawki')).toBe('produce');
    expect(guessGroceryCategory('Pomidory')).toBe('produce');
    expect(guessGroceryCategory('Pomidory malinowe')).toBe('produce');
    expect(guessGroceryCategory('Wiśnie')).toBe('produce');
    expect(guessGroceryCategory('Oliwa z oliwek')).toBe('pantry');
    expect(guessGroceryCategory('Jogurt naturalny')).toBe('dairy');
  });

  /* Broth is a carton on the shelf, not meat, though the meat word is the longer one. */
  it.each([
    ['Chicken broth', 'pantry'],
    ['Beef stock', 'pantry'],
    ['Hühnerbrühe', 'pantry'],
    ['Bouillon de poulet', 'pantry'],
    ['Kippenbouillon', 'pantry'],
    ['Caldo de pollo', 'pantry'],
    ['Caldo de frango', 'pantry'],
    ['Chicken breasts', 'meat'],
    ['Hühnerbrust', 'meat'],
    ['Hühnchen', 'meat'],
  ])('files %s under %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  /* Longest match wins, or the fruit and the drink swap aisles. */
  it.each([
    ['Watermelon', 'produce'],
    ['Water', 'beverages'],
    ['Orange', 'produce'],
    ['Orange juice', 'beverages'],
  ])('prefers the more specific keyword for %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  /* A short keyword inside a longer word is a coincidence, not a match. */
  it('keeps short keywords to whole words', () => {
    expect(guessGroceryCategory('Cornflour')).not.toBe('produce');
    expect(guessGroceryCategory('Cocktail sticks')).not.toBe('produce');
    expect(guessGroceryCategory('Corn')).toBe('produce');
  });

  /* "Eggs" landed under Other: "egg" is short, so only the whole word matched. */
  it.each([
    ['Eggs', 'dairy'],
    ['12 eggs', 'dairy'],
    ['Limes', 'produce'],
    ['Plums', 'produce'],
    ['Buns', 'bakery'],
    ['Hams', 'meat'],
    ['Teas', 'beverages'],
    ['Ajos', 'produce'],
    ['Uvas', 'produce'],
  ])('reads the plural %s as %s', (name, category) => {
    expect(guessGroceryCategory(name)).toBe(category);
  });

  it('knows the short words whose plural is not a plain "s"', () => {
    expect(guessGroceryCategory('Pilze')).toBe('produce');
    expect(guessGroceryCategory('Choux de Bruxelles')).toBe('produce');
    expect(guessGroceryCategory('Doperwten')).toBe('produce');
    expect(guessGroceryCategory('Æbler')).toBe('produce');
    expect(guessGroceryCategory('Vindruer')).toBe('produce');
    expect(guessGroceryCategory('Pães de forma')).toBe('bakery');
    expect(guessGroceryCategory('Eaux gazeuses')).toBe('beverages');
  });

  /* The plural is a whole word too: an "s" does not let a short keyword reach inside another word. */
  it('keeps a short keyword and its plural to whole words', () => {
    expect(guessGroceryCategory('Eggplant')).not.toBe('dairy');
    expect(guessGroceryCategory('Nutmegs')).not.toBe('dairy');
    expect(guessGroceryCategory('Sublimes')).toBeNull();
    expect(guessGroceryCategory('Cornsyrup')).not.toBe('produce');
  });

  it('ignores quantities and punctuation around the word', () => {
    expect(guessGroceryCategory('2 lbs chicken-thighs')).toBe('meat');
    expect(guessGroceryCategory('  MILK  ')).toBe('dairy');
  });

  it('says nothing rather than guessing wildly', () => {
    expect(guessGroceryCategory('Birthday candles')).toBeNull();
    expect(guessGroceryCategory('')).toBeNull();
  });

  it('carries no keyword twice, in one aisle or across two', () => {
    const seen = new Map<string, string>();
    const duplicates: string[] = [];
    for (const [category, words] of Object.entries(GROCERY_KEYWORDS)) {
      for (const word of words) {
        const first = seen.get(word);
        if (first) duplicates.push(`"${word}" in ${first} and ${category}`);
        else seen.set(word, category);
      }
    }
    expect(duplicates).toEqual([]);
  });

  it('carries no keyword that punctuation stripping would break', () => {
    // A keyword is matched against a normalized name, so one carrying
    // punctuation could never match anything.
    const unmatchable = Object.values(GROCERY_KEYWORDS)
      .flat()
      .filter((word) => word !== word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim());
    expect(unmatchable).toEqual([]);
  });
});
