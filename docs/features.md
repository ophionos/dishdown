# Dishdown features in detail

The README has the short list. This page describes each part as it works today.

## Recipes

- A recipe gallery with search, tag and folder filters, and sorting, as a grid or a
  compact list. A card shows the total time (prep + cook when the note has no total),
  else the prep or cook time alone. A card whose image does not load shows the
  placeholder. A list row shows the same data without the image: the favourite mark,
  the title, the time, the servings, the rating and up to three tags. The tags show
  only on wide screens; a phone shows only the title, the time and the servings.
- The search finds titles, tags, folders and ingredient names, without case or accents.
  Each word must match somewhere; `"..."` keeps words together. `ing:` limits a word to
  the ingredients (`ing:grão`, `ing:"leite de coco"`). Recipes whose title has every
  plain word come first.
- A recipe page with ingredient groups, steps, notes, a servings scaler (`?scale=2`) and
  ingredient checkboxes. The scaler changes every amount in a line ("6 ovos + 2 gemas"
  becomes "12 ovos + 4 gemas" at ×2). On the shopping list such a line stays one item,
  and its name shows the second amount scaled and added up.
- Units: each device can show amounts as written (the default), in metric or in US units
  (`/settings`). The recipe page, cook mode, print and share pages follow the setting; the
  edit form and the note always keep the stored text. In metric, cups, ounces and pounds
  become grams or millilitres: a cup of a food that is usually weighed (flour, sugar,
  butter, rice, ...) becomes grams, and a cup of milk or oil becomes millilitres. In US,
  grams of such a food become cups, other grams become ounces or pounds, and millilitres
  become teaspoons, tablespoons or cups. Spoons, counts and "copo" stay as written.
  Temperatures in the steps change between °C and °F. The shopping list shows its amounts
  in the device's units too.
- Recipe references: an ingredient line that is only a wiki-link to another recipe uses
  that recipe as an ingredient. `- [[Molho holandês]]` is one batch of it, and
  `- *½* [[Molho holandês]]` is half a batch. The line links to the recipe's page. The
  link finds a note by its file name, as Obsidian does, or by its path
  (`[[Molhos/Molho holandês]]`). A line with a unit (`- *150 g* [[Molho holandês]]`)
  also links, but it is a normal ingredient, because a note does not say how much one
  batch makes.
- Timers started from duration phrases in the steps ("cozer 10 minutos", "bake for
  25-30 minutes"). Several can run at once. They survive navigation and a reload.
- Cook mode, which keeps the screen awake (Screen Wake Lock API, needs HTTPS or
  localhost) and enlarges the text. For a recipe with two or more steps, "Step by step"
  shows one large step at a time, with Previous and Next buttons, the arrow and
  PageUp/PageDown keys, or a swipe. Each step lists the ingredients whose name it
  mentions, at the current scale (a hint matched by name, so it can miss or add one), and
  its durations are timer buttons. When this view opens or a timer starts, the page
  scrolls to the step if it is not in full view. The step is kept for the visit; "All
  steps" shows the whole page again. The choice is kept on the device.
- A print view ("Print" next to Cook mode, or the browser's print command): the title,
  the image, the times and servings, the ingredients at the current scale, the steps and
  the notes, in dark ink on white in every theme. Navigation, controls, timers, checkboxes
  and the cook history are left out. "Save as PDF" in the print dialog makes a PDF; there
  is no server-side PDF. A share link page prints the same way.
- Cook history on each recipe page: "Mark as cooked" with a date, a note and a photo.
  The browser shrinks the photo to a JPEG under 512 KB before upload. The history is
  stored in the note's frontmatter, so it stays with the recipe. A photo file is deleted
  when its entry is deleted or its photo is replaced. The Obsidian plugin's
  `## Cook History` body section is hidden on the page when the frontmatter has a history.
- A recipe that other recipes use as an ingredient (a line such as `- [[Molho holandês]]`)
  lists those recipes under "Used in" on its page. The section is hidden when there are none,
  and a share link page never shows it.

## Editing

- "Edit" on a recipe page opens a form with the tags, times, servings, ingredients,
  steps, notes, image and nutrition. The tag field shows each tag as a chip. Enter or a
  comma adds the typed tag, and the field suggests the tags of all recipes. A tag cannot
  hold a space or a comma. Category tags such as Meat or Dessert are normal tags. A tag
  that was already in the note keeps its spelling, so `#Food` stays `#Food`. A section
  is a list with one item per line and `## Name` lines for groups. Only the changed parts of the note are rewritten, so the rest of the
  file keeps its bytes and line endings. RecipeMD notes are edited the same way.
- The notes section is `## Notas` in a Portuguese install and `## Notes` in an English
  one. New recipes, imports and the edit form write that word. The form finds either
  word in any install, so a note with `## Notes` in a Portuguese install keeps its notes.
- "Edit as Markdown" (CodeMirror) edits the whole note. A save is refused when the file
  changed since the page opened (in Obsidian or a sync tool, for example).
- An optional rename changes the file name and keeps the recipe on the plan and the
  list. When the note's `# Title` heading had the old name, the heading changes too.
  "Update links to it in other notes" (on by default) rewrites `[[links]]` and
  `[text](Name.md)` links to the recipe in every note of the data folder, except the
  trash; the form says how many lines will change first. A link that could also mean
  another note with the same name is left as it is and listed. A rename made outside Dishdown is followed
  too, when the file content did not change.
- Delete moves the note to `trash/` in the data folder. Meals on the plan and items on
  the list stay, marked as missing.
- "Trash" on `/settings` lists the deleted recipes, newest first, with their folder and
  the day of the delete. "Restore" puts a note back in the folder it came from (the folder
  is made again if it is gone), and the plan and the list show it again. When a recipe
  has that name by then, the note comes back as "Name (2)", with its `# Title` heading
  renamed too; meals and list items then stay with the other recipe. "Delete forever"
  (one note) and "Empty trash" erase the notes after a second click, with the images in
  `images/` that only those notes used. Files next to the notes in `recipes/` stay. When
  a note cannot be deleted (no permission, or locked), the page says how many are left.
- "New recipe" on the gallery creates a note in a folder, in RecipeMD format by default.
  It has the same tag field as the edit form, and adds no tags of its own. The note gets
  the household's shape: only the fields that have a value, a `created:` date and time,
  and each amount in RecipeMD emphasis (`- *200 g* de aveia`).
- Editing needs a connection.

## Nutrition estimates

- In the edit form, under "Image and nutrition", "Estimate from ingredients" estimates
  energy, protein, fat, carbohydrate, fibre and salt from the ingredients as saved, with
  recipe references expanded as on the shopping list. It shows the values per serving, or
  for the whole recipe when the note has no servings. It is always labelled as an
  estimate. A nutrient that some counted ingredient has no value for is marked.
- Each ingredient shows its status: counted (with the food, the table and the grams), no
  amount (`q.b.`), weight not known (give grams per piece, per that unit, or per ml), or
  no food chosen (with suggestions from each enabled table, and a search). "Change" and
  "Remove match" change a counted line. After each change the estimate runs again.
- Dishdown never picks a food by itself: you confirm each one. The chosen foods and your
  gram weights are kept in `nutrition/mapping.json` in the data folder, so they apply to
  every recipe. A weight per ml also sets that food's density for the unit display and the
  pantry, so "1 cup flour" has one weight everywhere.
- "Use these values" fills calories, protein, fat and carbohydrate in the form. Nothing
  is written to the note until you save the form. Fibre and salt are only shown. The
  fields are per serving, so the button needs servings in the note.
- The attribution line of each table whose data the panel shows is under the estimate.
- Tables: USDA SR Legacy is included. INSA (Portugal) and CIQUAL (France) cannot be
  included because of their licences: download the table, run
  `npm run nutrition:convert -- insa <file> --version <v>` (or `ciqual`) in a copy of the
  repository, and copy the JSON file into `nutrition/` in the data folder. A file there
  with the id of an included table is used in its place.
- Settings, "Nutrition sources": each table with its version and food count, whether it
  is used, and the order in which the estimate tries them (by default INSA, CIQUAL, USDA,
  then the others). An ingredient uses the first enabled table in which a food was chosen
  for it. Files that could not be loaded are listed with the reason.
- The estimate needs a connection.

## Import

- From a web address: pages with schema.org Recipe data (most recipe sites have it),
  YouTube or TikTok descriptions, and per-site rules for Portuguese sites without that
  data. A page without recipe data is read as text, with a warning to check every field.
- From pasted text, with English or Portuguese section words.
- The form shows the result to check before the note is created. The image is saved
  into `images/`. Import reads only public addresses (no local network), with limits of
  5 MB and 15 s. A page or text that takes over 10 s to read is refused as too complex.
- From files: `/import` (linked from New recipe) reads schema.org JSON files and Mealie
  recipe exports (`.json`, or a `.zip` with its image) in the browser. It shows how many
  recipes it found, then creates them one by one in a folder you choose. A taken name is
  skipped, or kept with a number ("Name (2)"). One recipe can open in the New recipe form
  to check first. A Mealie full backup is refused. Its image is uploaded into
  `images/imported/` when the form opens. If the form is left without saving, the server
  deletes that image after a day, unless a note (also one in the trash) names it.
- With AI (optional, off by default): when the server has an OpenAI-compatible endpoint
  set up (`DISHDOWN_AI_URL`, `DISHDOWN_AI_MODEL`, and `DISHDOWN_AI_KEY` if the provider
  needs one), New recipe shows "Read a photo of a recipe with AI" and a "Read with AI"
  button next to "Read text". The photo is resized in the browser first. **The configured
  provider receives the photo or the text.** A local server (LM Studio, Ollama) keeps
  them on your network; a cloud provider does not. The answer must be valid recipe JSON,
  or nothing is filled in. The result always comes with a warning to check every field.
  The server waits up to 120 s for the model. Without `DISHDOWN_AI_URL`, nothing changes.
- Every import converts US measures to metric once, so the new note holds metric: cups
  and fl oz to ml, oz and lb to g, with the original amount after the line
  ("240 ml flour (1 cup)"). A metric amount that the line already gives is used.
  Tablespoons and teaspoons stay. Volume stays volume: there is no density table.
  Steps and notes get °C for °F ("175 °C (350 °F)"), unless they already give °C.

## Meal plan

- `/plan` shows one week at a time. Each day has the configured meal types (Lunch and
  Dinner; Almoço and Jantar for `pt-PT`), each with an optional time window
  (`13h30~15h`) or "not at home". A recipe that takes longer than its window gets a
  warning. The window is chosen with hour and minute selects (minutes in steps of 5).
  `/settings`, "Appearance", sets a clock for the whole household: 24-hour (`13h30~15h`,
  the default) or 12-hour (`1:30 PM–3 PM`, with an AM/PM select). It changes the picker
  and the window labels, not the calendar feed or the API. A typed window also reads
  `1:30 pm`. The window form has "Apply to every day this week", which sets the form's
  window (or "not at home") on all seven days of that meal type. "Copy" keeps the window
  in the page; a "Paste" button then shows on every meal slot, in any meal type or week,
  until "Done" or Escape clears the copy.
- Meals can be dragged between the meal slots of the week and the unscheduled queue (on
  a touch screen, a long press starts the drag); the move form in a meal's editor stays.
- Each meal type can have a default time, set in "Meal types" at the bottom of `/plan`.
  A day without its own time for that meal uses the default, shown with a dotted border.
  The default also counts for the "too long" warning, the suggestions, the calendar feed
  and the API. A day can set its own time or "not at home"; "Clear" on that day goes
  back to the default. A default is always a time, never "not at home".
- A "Redom" meal makes extra portions. The extra portions are absolute: "Redom +2"
  means 2 portions at any scale, and the scale does not multiply them. Its leftovers
  entry goes to the first free meal after it, up to the end of the next day (a lunch
  feeds the same day's dinner). A free
  meal has nothing planned, is not "not at home", and is of a meal type marked "Takes
  leftovers" (all types by default). With no free meal, the leftovers go to the
  unscheduled queue. Moving the Redom meal, or marking the leftovers' meal "not at home",
  places them again.
- A meal without a recipe (only a name) can also be a Redom meal. Its leftovers show its
  current name, and add nothing to the shopping list.
- A meal's editor shows the recipe's servings next to the scale, and the servings at the
  new scale. With Redom on, it also shows the split: eaten at the meal, leftovers, and
  cooked in total (for example 8 + 2 = 10 at servings 4, scale 2, 2 extra). A recipe
  with no servings value is doubled by Redom, and the editor says so.
- "Copy this week to…" copies the meals of the week shown into another week (any date
  picks its week; the default is the next week), then opens that week. Each meal keeps
  its recipe or name, its scale and its Redom portions, on the same weekday and meal
  type. Time windows, "not at home" and the unscheduled queue are not copied; the target
  week keeps its own windows. Leftovers entries are not copied: each copied Redom meal
  gets its leftovers placed again by the rule above. Meals the target week already has
  stay, and the copies come after them. Nothing is added to the shopping list.
- "Add to list" puts the planned recipes of a date range on the shopping list, with the
  extra portions included.
- Nutrition totals (#133): under each day with meals, a line adds the calories, protein,
  fat and carbs of the day, at one serving per meal (per person; the scale and Redom
  portions do not count). The values are the ones saved in each recipe note; the estimate
  does not run. A meal without a recipe, or whose note lacks a value, makes the line
  "incomplete" with the number of such meals; the values that exist still add. A day
  whose meals have no saved values says so, and never shows 0 kcal. Under the week's
  heading, the daily average covers the days that have at least one saved value. Both are hidden when
  Nutrition is off in `/settings`.
- Calendar feed: `/settings` makes a private address (`/feed/<token>.ics`) that a phone
  or desktop calendar subscribes to. It has the meals of the last 4 weeks and all
  future meals. A meal with a time window is a timed event; one without is an all-day
  event named "<meal type>: <title>". Leftovers appear as "<meal type>: Leftovers:
  <title>"; "not at home" meals do not. A recipe meal links to its page. The address
  works without a login, in every auth mode, until it is revoked.
- "Suggest" in a meal's add form ranks recipes with a suggester mode ("Find new
  recipes", "Rediscover favorite recipes", "My Go-to recipes", "Use what I have"), from
  the cook history, the `favorite` field and the pantry. Recipes longer than that meal's
  time window are left out.
- "Pantry coverage" is a scoring rule for any mode: the share of a recipe's ingredient
  lines that `pantry.md` has, by name, whatever the amount. Staples (salt, pepper, water,
  oil) and "q.b." lines do not count. "Use what I have" ranks by it first, then by the
  longest time since the recipe was made. A suggestion shows "3/4 in the pantry".
- A meal's add field suggests recipe titles as you type, and matching ignores accents and
  case. While the text starts the first suggestion's title, that suggestion is
  highlighted and Enter takes it. The arrow keys move the highlight. Escape closes the
  list; Enter then adds the text as a meal without a recipe. Text that does not start the
  first title also adds a meal without a recipe.
- `/settings` edits the modes: add one, change its filters and scoring rules, reorder,
  delete, or pick the default. A built-in mode can be reset but not deleted.

## Shopping list

- Add a recipe from its page at the current scale, add a planned date range, or type an
  item ("2 kg batatas"). Enter empties the field at once, so the next item can be typed
  while the last one is sent; the items reach the list in the order typed. Text the
  server refuses comes back into the field with the reason.
- The add field suggests the items typed before, the most frequent first. It matches
  the name after a typed amount, so "2 kg bat" offers "batatas", and a pick adds
  "2 kg batatas" at once. The history is shared by the household and stays when the
  list is cleared. Items from recipes and the plan are not counted.
- Recipe names on the list open the recipe in a new tab: in the "from" line under an item,
  in the "By recipe" group headings, and in "Recipes on this list" (which keeps the scale).
  A recipe whose note is gone stays plain text.
- The same ingredient from several recipes becomes one line. Removing one recipe takes
  away only its share.
- Amounts follow the recipe. When a recipe on the list or a planned meal changes (in the
  app, in Obsidian or through a sync tool), its amounts on the list change too. A recipe
  added from its page keeps the ingredients that were picked in "Add to list": a new
  line in the recipe is not added, and a picked line that changed into another
  ingredient leaves the list. A planned meal takes every line of the recipe. A checked
  item stays checked when only its amount changes. A recipe that was deleted keeps its
  last amounts on the list.
- Amounts of one ingredient in different units add up: "1 kg arroz" and "200 g arroz"
  make "1.2 kg", and "1 cup" and "100 ml" of milk make one line in millilitres (each
  device then shows it in its own units). Mass and volume never mix, and spoons stay a
  line of their own. Amounts in one unit stay in that unit, except that grams and
  millilitres show as kilograms and litres from 1000 ("600 g" and "600 g" make "1.2 kg").
- A recipe reference adds the linked recipe's ingredients, at the batches times the
  scale. The dialog marks those rows "from <recipe>". They belong to the recipe that has
  the reference, so removing that recipe removes them. References inside the linked
  recipe are followed four levels deep. A reference to a missing note, a file name that
  two notes share, or a loop back to a recipe already on the path stays one normal line.
- Items are grouped by supermarket aisle (in Portuguese for `pt-PT`) or by recipe.
- "Move to another aisle" on an item (the arrows button) moves it to another aisle, or to
  a new one, and remembers the choice for the household in `aisles.md` in the data folder.
  The next time an item of that name is on the list, it goes there. The name matches
  whole, ignoring case, accents and plurals: "Cebolas" and "cebola" share one choice,
  "cebola roxa" does not. Choosing the item's usual aisle forgets the choice. `aisles.md`
  can be edited in Obsidian: a `## Aisle` heading, then one `- item` line per item; an
  edit applies at once. A new aisle comes after the usual ones and before "Other".
  Moving needs a connection.
- "Arrange aisles" (next to "Clear list", when grouped by aisle) puts the aisles in the
  order of the shop with up and down buttons. "Other" stays last. The order is kept for
  the household in `aisles.md`: every aisle becomes a `## Aisle` heading in that order,
  with its items under it, and the frontmatter gets `aisleOrder: arranged`. Without that
  key, the usual order applies. After arranging, a new aisle from "Move to another aisle"
  comes at the end, before "Other".
- Shops: "Arrange aisles" also lists the household's shops ("Add shop", and a remove
  button on each). The first is the default. With two shops or more, each aisle has a
  shop picker, and the list page shows a "Show the items of" filter ("All shops", then
  each shop), remembered on each device. Each shop shows its aisles in the arranged
  order. In `aisles.md` a shop is a tag on the aisle heading, `## Peixaria @Mercado`, and
  the frontmatter lists the shops (`shops: [Supermercado, Mercado]`). Removing a shop
  sends its aisles to the default shop. "Move to another aisle" also offers the shop: that
  choice is for this list only, and choosing the aisle's own shop undoes it. With a shop
  shown, "Remove checked" removes only that shop's checked items.
- A pantry: `pantry.md` in the data folder lists what the household has, one item per
  line, in the same shape as recipe ingredients. Headings (`## Congelador`) only group
  the lines. Edit it in Obsidian or any text editor, or from the list: "Add to pantry"
  adds the item as a line with no amount, and "Remove from pantry" deletes its line (when
  several lines match, the list asks which one). "Add checked to pantry", next to "Remove
  checked", adds each checked item that the pantry does not cover yet, in one write; it
  skips an item that the pantry already matches. The message after it offers "Remove
  from the list" for those items, with the normal Undo.
  - The "Pantry" page (`/pantry`, in the menu) shows `pantry.md` by group. It adds and
    removes lines, changes or clears the amount of a line, moves a line to another group,
    adds and renames groups, and filters the lines with a search field (case and accents
    do not matter). "Edit as Markdown" edits the whole file; if the file changed since the
    editor opened, the save is refused and your text stays. The page can be read offline,
    and adding and removing lines work offline (see "Offline use"); the other changes need
    a connection. Without `pantry.md`, the first add creates it.
  - A pantry line with no amount (`- Azeite`) covers the item. The item moves to the
    collapsed "In the pantry" group at the end of the list.
  - A line with an amount (`- *1 kg* arroz`) is subtracted. Masses convert (g, kg, oz,
    lb), and so do volumes (ml, l, spoons, cups). A volume and a mass convert when the
    food has a density, from your gram weights per ml or the built-in table (flour, sugar,
    butter, milk, ...). When something is left to buy, the item stays in
    its aisle with the rest. When the units do not convert (`lata` against `g`), the
    item is covered and marked "units differ".
  - "Buy anyway" puts a covered item back in its aisle until it leaves the list.
  - Copy and the "to buy" count leave out covered items. Checking an item off does not
    change the pantry.
  - "Mark as cooked" on a recipe page offers "Take from the pantry" (#132): the recipe's
    ingredients at the scale on the page that match a pantry line with an amount, each
    with the amount before and after, checked by default. "Take" writes the new amounts
    in one change; a line that reaches zero is removed (it never becomes a line with no
    amount, which means "we have it"). When the amount passes what one line holds, the
    rest comes from the next line of that name. A line whose units do not convert shows
    "units do not match" and stays as it is; so does a line that gives the amount after
    the name (`- arroz 1 kg`), which is not offered. "Undo" in the message after it puts
    the lines back, unless `pantry.md` changed in the meantime. Needs both the Pantry and
    Cook history.
- The built-in staples (salt, pepper, water, oil, "q.b." lines) start unselected in the "Add to
  list" dialog, with the badge "Staple". This is separate from the pantry.
- Check-offs appear on other open devices at once (Server-Sent Events).
- "Copy" puts the list on the clipboard as text.
- After you remove an item, the checked items, a recipe, the planned meals or the whole
  list, an "Undo" button appears for about 10 seconds. It puts the rows back
  with their check-offs, "Buy anyway" and shop choices. A recipe or meal that you added
  again meanwhile is not added twice, and an item that is on the list again keeps the "Buy
  anyway" and the shop it has now. The button is gone after the next removal or a reload.

## Offline use

- A service worker saves the app, every recipe page, the shopping list and the meal
  plan of this week and the next. Images are saved after they are viewed once.
- With no connection, saved pages open and check-offs still work. They are saved on the
  device and sent when the connection returns.
- An item typed on the list with no connection is saved on the device too. It shows in
  an "Added offline" group, marked "Waiting to send", and moves to its aisle when the
  server takes it. "Remove" takes it out before it is sent. If the server answered too
  late the first time, the item is not added twice.
- "Add to list" on a recipe page or on the plan page with no connection is saved on the
  device too. The recipe dialog and the plan form say so. The recipe (with its scale)
  or the planned days show in the list's "Added offline" group with "Remove", and go to
  the server when the connection returns, from any page. Planned days add the meals
  that are planned when they are sent; days with no meals add nothing. A recipe that is
  gone by then is dropped, with a message when the list page sends it.
- Plan changes made with no connection are saved on the device too: adding, moving,
  rescaling and removing a meal, the leftovers portions of a meal that is already on the
  server, a day's time windows and "Copy this week". The plan shows them applied, marks
  a meal as "Waiting to send", and lists every change under "Not sent yet" with "Remove".
  They are sent in order when the connection returns, from any page. Meal type changes
  and the leftovers of a meal added offline need a connection. If the server refuses a
  change (a meal that was removed meanwhile), the plan says how many were not saved.
- On the pantry page, adding and removing a line with no connection is saved on the
  device. An added line shows in its group, marked "Waiting to send"; a removed line is
  struck through, with "Keep". Because `pantry.md` can change meanwhile (Obsidian, a sync
  tool), a removal deletes the line only if the same text is still there; if not, the
  page says how many pantry changes were not saved. An added line is never written twice.
  "Add to pantry" on the shopping list is saved the same way. Amounts, moves, groups and
  the Markdown editor need a connection.
- Removing items or a recipe from the list needs a connection. Editing a recipe and
  creating one need a connection too.
- After an update of the app, a notice "A new version is ready" with a "Reload" button
  appears. The new version starts only when you tap it, so a recipe you edit is not cut off.
- A service worker runs only over HTTPS or on `localhost`, so serve Dishdown with
  `tailscale serve` or another HTTPS proxy.
- The app can be installed: the web manifest has the SVG icon and 192 and 512 px PNG
  icons (also a maskable one for Android), and the pages link a 180 px
  `apple-touch-icon` for "Add to Home Screen" on iOS.

## Share links

- "Share" on a recipe page makes a public, read-only address (`/s/<random token>`) for
  that one recipe. A link expires after 1 day, 7 days or 30 days, or never, and can be
  revoked on the recipe page or on `/settings`.
- The shared page has the recipe with scaling and timers. It has no cook history, no
  way into the rest of the app, and it serves only that recipe's images.
- Anyone who has the address can read the recipe, so treat it like a password.
- "Share" on the shopping list page makes a link to the list. The visitor sees the items
  by aisle, with amounts in their own unit setting, and the list changes on their screen
  as the household checks items off. They can check items off and on, and nothing else:
  no adding, changing or removing, and no sources or names of the household. The dialog
  offers "All shops" or one shop (when the list has shops), how long the link works (1, 7,
  30 days or never) and a name. A check-off made through the link shows the name as who
  checked the item ("share" when the link has no name). A visitor needs a connection:
  a check-off made offline is not saved.
- "Share" on the meal plan page makes a link to this week (Monday to Sunday by the
  server's date, so the same link stays useful week after week). The visitor sees each
  day's meals by meal type, the time window of a meal type ("Not at home" for an away
  window) and leftovers marked. A meal with a recipe opens that recipe, read-only, with
  "Back to the week"; a custom meal is plain text. Only the recipes of this week's meals
  open. The link has an expiry and an optional name like the list link.
- List and plan links follow the Share links setting and the Shopping list or Meal plan
  setting: while either is off, the link answers "not found". `/settings` lists every
  active link with what it shares (recipe, shopping list with its shop, or "Meal plan:
  this week") and its name, and revokes any of them. A signed-in read-only user sees no
  share controls and no link addresses.

## API and MCP

- `/settings` makes API tokens for other programs. A token is shown once and can be
  revoked there.
- A token is "Read only" (the default) or "Read and write". A read-only token cannot
  change anything. The list of tokens shows the access of each one. Tokens made before
  this choice existed are "Read and write".
- With a token, a program reads the shopping list, adds an item, checks an item off or
  unchecks it, puts a recipe or the planned meals of a date range on the list, reads the
  meal plan of a date range, adds, moves and removes a planned meal (a removal cannot be
  undone), reads the pantry and adds or removes a pantry line, searches recipes (by title,
  tag or ingredient) and reads one recipe (`/api/v1/...`). A change records the token's
  name as the user (the pantry file has no place for one).
- An AI assistant uses the same operations as MCP tools at `/mcp`.
- There is no Home Assistant integration in the project; its REST integrations can call
  the API. See [`api.md`](api.md).

## Interface

- English and European Portuguese. The server sets the default; each device can pick
  another on `/settings`.
- Themes: System, Light, Dark, AMOLED (pure black) and eInk (black on white, no
  transitions, grayscale images), per device.
- Units: as written, metric or US, per device (see "Recipes").
- Features: `/settings`, "Features", turns the Meal plan, Shopping list, Pantry,
  Nutrition, Cook history, Suggestions, Share links and AI import on or off for the whole
  household. Recipes are always on. A feature that is off leaves the menu and its buttons,
  and its pages, API routes, MCP tools and the calendar feed answer "not found". Nothing
  is deleted: turn it on again and its data is back.
  - The Pantry needs the Shopping list, and Suggestions need the Meal plan. With the List
    off, the Pantry is off too; its checkbox is greyed out with the reason.
  - With the Pantry off, the shopping list does not subtract what `pantry.md` holds, and
    Suggest hides "Use what I have" and the "Pantry coverage" rule. The ingredient
    search stays.
  - With the Meal plan off, items already added from the plan stay on the list.

## Sign-in (optional)

- A shared password (`basic`), or the user from a reverse proxy such as
  `tailscale serve` (`header`). See "Authentication" in the README.
- Read-only sign-in: a second password (`basic`), or a list of proxy users (`header`),
  signs in as read-only. A read-only person sees the recipes, the plan and the list, and
  checks items off the list; nothing else can be changed, and share links and tokens are
  not shown.
