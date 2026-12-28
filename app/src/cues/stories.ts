/**
 * Sleep stories: original, slow, nearly plotless passages read aloud in the person's guidance voice.
 * Each passage is short, so the reader pauses often. Nothing happens suddenly; every image is
 * warm, low and settling. Written for this app.
 */

export interface Story {
  id: string;
  title: string;
  summary: string;
  passages: string[];
}

export const STORIES: Story[] = [
  {
    id: 'lantern_keeper',
    title: 'The Lantern Keeper',
    summary: 'An evening walk along a harbour wall, lighting lanterns one by one.',
    passages: [
      'At the end of the harbour there is a long stone wall, and along the wall there are lanterns. Every evening, someone walks the length of it and lights them, one at a time. Tonight, that someone is you.',
      'The air is cool and still. The water beside the wall barely moves. It rises a little, and falls a little, the way a sleeper breathes.',
      'You carry a small taper, its flame steady and gold. There is no hurry. The lanterns have waited all day, and they can wait a moment longer.',
      'At the first lantern you open the little glass door. It swings on its hinge without a sound. You touch the flame to the wick, and a soft light settles into the glass.',
      'You close the door and walk on. Your footsteps are slow on the stones. Each one lands, and rests, and lifts again.',
      'The second lantern. The third. Each small light joins the others, and the wall behind you becomes a line of warm points, reflected in the dark water.',
      'Out past the harbour, the sea is wide and quiet. A long way off, a boat rests at anchor, its own lamp glowing like a low star.',
      'You notice how heavy the taper feels now, pleasantly heavy, the way your arms feel at the end of a long, good day.',
      'The fourth lantern. The fifth. You have done this so many times that your hands know the way. There is nothing to think about. Only the small door, the flame, the glow.',
      'Somewhere, a rope creaks gently against a post, and then is still. The water laps once against the stone, and then is still.',
      'Near the end of the wall there is a bench, worn smooth by many evenings. You sit. Behind you, the whole line of lanterns glows, steady and warm.',
      'The lights will keep their watch all night. You do not have to. You can let your eyes close, and let the harbour hold everything, the boats and the water and the quiet, until morning.',
    ],
  },
  {
    id: 'tide_pools',
    title: 'Tide Pools at Dusk',
    summary: 'A low tide, a warm rock, and small still pools of evening light.',
    passages: [
      'The tide has gone out a long way. Where the sea was this morning, there is now a wide shelf of dark rock, scattered with small pools, each one holding a little piece of the evening sky.',
      'You walk out slowly across the rock. It is still warm from the afternoon sun. The warmth comes up through your feet and into your legs.',
      'You find a flat place beside a pool and sit down. The water in the pool is perfectly clear and perfectly still.',
      'At the bottom, a few smooth stones rest in the sand. A strand of seaweed sways, very slowly, though you cannot feel any current at all.',
      'The sky turns from gold to rose, and the pool turns with it. You watch the colours change without trying to name them.',
      'Far out, the sea breathes in and out against the edge of the rock. The sound is soft and long, and it comes again, and again, without ever needing anything from you.',
      'A small shell lies at the edge of the pool. You pick it up and hold it in your palm. It is cool and light and perfectly shaped. You set it back exactly where it was.',
      'The rose fades to lilac. The first star appears, and then a second, and both of them appear again in the water below.',
      'Your shoulders have dropped without your noticing. Your hands rest loose in your lap. Your breathing has slowed to match the slow sea.',
      'The rock is still warm beneath you. The pool is still clear. There is nowhere else to be.',
      'In a while, the tide will turn and come gently back, filling the pools one by one, smoothing the sand. It knows the way. It always has.',
      'You can rest here as long as you like, under the deepening sky, while the stars gather in the water and the sea goes on breathing for you.',
    ],
  },
  {
    id: 'slow_train',
    title: 'The Slow Train North',
    summary: 'A night train through snowy country, a warm compartment, and nowhere to be until morning.',
    passages: [
      'The night train leaves the city slowly. The lights of the platform slide past the window, one after another, and then there is only the dark and the soft rocking of the carriage.',
      'Your compartment is small and warm. There is a folded blanket at the foot of the bed, a little lamp with a cloth shade, and a window with the blind half drawn.',
      'The wheels find their rhythm on the rails. A low, even sound, over and over, steady as a heartbeat.',
      'Outside, snow has begun to fall. In the glow from the window you can see the flakes drifting past, unhurried, each one finding its own way down.',
      'You unfold the blanket. It is heavy and soft. You draw it up over your knees, and the warmth gathers there and stays.',
      'Somewhere a few carriages away, a door closes gently. Then there is only the rocking, and the rails, and the quiet.',
      'The train passes a small village. A few windows glow yellow in the snow. Smoke rises from a chimney and leans away into the dark. And then the village is gone, and the fields return, wide and white and still.',
      'You turn off the lamp. Now the window is a soft grey square, and the snow drifts across it, and the train carries you on.',
      'There is nothing you need to do on this journey. The driver knows the way. The rails know the way. You only have to lie here and be carried.',
      'The rocking deepens, slow and wide. Your body moves with it, a little to one side, a little to the other, like a boat on a calm sea.',
      'Mile after mile, the snow keeps falling, softening every sound, smoothing every edge of the country outside.',
      'When you wake, it will be morning, and you will be somewhere new. Until then, the night belongs to the train, and the snow, and your long, easy sleep.',
    ],
  },
  {
    id: 'cedar_library',
    title: 'The Cedar Library',
    summary: 'An old wooden library on a rainy night, with a reading chair by the fire.',
    passages: [
      'At the top of a quiet hill there is an old library, built of cedar wood. On rainy nights it smells of cedar and paper, and the rain on the roof makes a sound like a hundred soft fingers drumming.',
      'You come in from the rain and close the door behind you. Inside it is warm, and dim, and very still. A small fire glows in the hearth at the far end of the room.',
      'The shelves rise up into the shadows, full of books with faded spines. No one else is here. The whole library is yours tonight.',
      'You walk slowly between the shelves. The floorboards give a little under your feet, a soft, familiar creak, like an old house settling.',
      'You run your fingers along a row of books. Leather, cloth, paper. You choose one without reading its title, because tonight the title does not matter.',
      'By the fire there is a deep armchair with a wool blanket over one arm. You sit, and the chair takes your weight completely.',
      'You open the book on your lap. The pages are thick and cream coloured. You read a line, and then another, and the words are calm and slow and ask nothing of you.',
      'The fire settles. A log shifts and glows a deeper orange. The warmth reaches your hands, your face, your feet.',
      'Above you, the rain keeps up its gentle drumming on the cedar roof. It is steady, and it is far away, and it has nothing to do with you.',
      'Your eyes move more slowly across the page. The lines begin to blur together, soft and grey, like the rain on the windows.',
      'You let the book rest open on your lap. You let your head rest against the wing of the chair. The library keeps its quiet around you.',
      'The fire will burn low on its own. The rain will ease on its own. And the books will keep their stories safe on the shelves, while you sleep in the warm cedar dark.',
    ],
  },
];

export function storyById(id: string | null | undefined): Story | null {
  return STORIES.find((s) => s.id === id) ?? null;
}
