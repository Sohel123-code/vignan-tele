// The prescribed Excel format, shared by the upload screen and the server parser.
export const callListColumns=[
  {key:'student_id',required:true,example:'CSE001',note:'Roll number'},
  {key:'student_name',required:true,example:'Student name'},
  {key:'parent_name',required:true,example:'Parent or guardian name'},
  {key:'parent_phone',required:true,example:'Replace with 10-digit mobile',note:'This is the number we call'},
  {key:'attendance',example:'92'},
  {key:'marks',example:'85'},
];
