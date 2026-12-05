// The shipped table contains several alternative new-server schedules. Keep
// the chosen versions and their companion rows together. Each selected ID
// still uses its own ActFrame schedule, including gaps between periods.
const launchVersions = [
  // The current task/skin theme and the two linked-gift periods.
  {
    selected: [1003006, 1006006, 175007, 184016, 184017],
    superseded: [1003001, 1003004, 1006002, 1006004, 175003, 175005, 184005, 184006, 184011, 184012]
  },
  // Standard monthly pass. The anniversary pass has its own experience item.
  { selected: [1004014], superseded: [1004001, 1004013] },
  // Anniversary privilege campaign, including its sign-in and pass.
  { selected: [1060011, 1060012, 1060013, 1060014, 1060015], superseded: [1060001, 1060002, 1060003, 1060004, 1060005] },
  // Triple Match. Keep the 0528 first period and the 0904 day-15 period.
  {
    selected: [1017015, 1018014, 1019314, 186314, 187314, 1023023, 1017022, 1018021, 1019321, 186324, 187321, 1023321],
    superseded: [1007004, 1007006, 1007007, 1008004, 1008005, 1008006, 1016004, 1016005, 1016006,
      184304, 184305, 184306, 182007, 182010, 182012, 1009009, 1009011, 1009012]
  },
  // First Monopoly period, including Ver.book_act/recharge, wheel and theme.
  {
    selected: [1039013, 1040013, 1065213, 188055, 186513],
    superseded: [1033001, 1039006, 1035001, 1040006, 1009015, 1023222, 188045, 188049, 184501, 186506]
  },
  // Diamond Vein's 0904 twin/four-pole periods and separate previews.
  {
    selected: [1051012, 1051013, 105811, 105812],
    superseded: [1051001, 1051004, 1051006, 1051007, 1051008, 1051010, 1051011, 105802, 105804, 105805, 105806, 105808, 105809]
  },
  { selected: [106042, 106043, 106044, 106045], superseded: [106026, 106027, 106028, 106029, 106031, 106036, 106037] },
  { selected: [1015006], superseded: [1015005] },
  { selected: [182608, 182609, 182610, 182611], superseded: [182604] },
  // Baking Workshop (day-8 new-server launch): main event, shops and paid gift mall (186802).
  { selected: [1101002, 186703, 186704, 186802], superseded: [] }
];

export const SELECTED_LAUNCH_ACTIVITY_IDS = Object.freeze(launchVersions.flatMap(group => group.selected));
const supersededLaunchActivityIds = new Set(launchVersions.flatMap(group => group.superseded));

export function isSupersededLaunchActivity(actId) {
  return supersededLaunchActivityIds.has(Number(actId));
}
