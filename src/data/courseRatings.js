// Scratch ratings for the handicap (game/handicap.js): what a scratch golfer is expected to shoot
// on each course, from the balance simulator. The rating is the mean 18-hole score of the
// balance runs' skilled baseline golfer (skill 0.9, Common clubs, standard setting, no archetype
// perks) in normal conditions (each course's own wind and real lies) over 1000 rounds per course,
// rounded to 0.1, made by scripts/tools/rate-courses.mjs (full numbers in
// qa/proof/handicap/ratings.json). Slope is 113 on every course. Run the tool again and update
// these if a course or the ball physics changes.
export const SLOPE = 113;
export const COURSE_RATINGS = Object.freeze({
  parkland: 68.9, // par 72, mean 68.93, 95% 68.75 to 69.12
  links: 70.1, // par 72, mean 70.06, 95% 69.87 to 70.25
  desert: 68.6, // par 72, mean 68.62, 95% 68.44 to 68.79
  alpine: 70.4, // par 72, mean 70.44, 95% 70.24 to 70.64
  tropical: 68.7, // par 72, mean 68.66, 95% 68.49 to 68.82
  augusta: 75.5, // par 72, mean 75.48, 95% 75.24 to 75.71
  standrews: 73.2, // par 72, mean 73.20, 95% 72.99 to 73.40
});
export const courseRating = (id) => (Object.prototype.hasOwnProperty.call(COURSE_RATINGS, id) ? COURSE_RATINGS[id] : null);
