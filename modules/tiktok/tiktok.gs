/**
 * ACE CENTRAL module "tiktok" — TikTok User Management.
 * Ported from ameen2547/tiktok-user-management (Code.gs) by scripts in the
 * ACE CENTRAL migration: functions/constants are prefixed tk / TK_ so they
 * cannot collide with other modules, doGet/checkLogin were removed, and the
 * browser reaches these functions only through tiktokCall(), which checks the
 * shared ACE CENTRAL login first.
 */
/**
 * TikTok User & VJ Management Web App
 */

const TK_USER_SHEET_NAME = 'User_Mapping';
const TK_VJ_SHEET_NAME = 'vj mc all'; // Requested VJ roster: TikTok ID/handle is in column H.
const TK_LEGACY_VJ_SHEET_NAME = 'vj mv all'; // Compatibility fallback; also read TikTok ID from H.
const TK_ADMIN_SHEET_NAME = 'Admins';
const TK_LOG_SHEET_NAME = 'Logs';
const TK_GIFT_DETAIL_SHEET_NAME = 'Gift_Details'; // New detail ledger; User_Mapping keeps its existing schema.
const TK_GAME_SESSION_SHEET_NAME = 'Game_Sessions'; // Collection/session metadata kept separate from gifts.
const TK_GAME_ROUND_SHEET_NAME = 'Game_Rounds'; // One row per round; re-imports overwrite by Collection + Round.
const TK_FALLBACK_TEAM_NAME = 'ACE'; // Historical records with missing/unmatched VJ/team are grouped under ACE.

function tkGetSpreadsheet_() {
  return aceCentralOpen_('userMapping');
}

// Prefer the requested roster tab while retaining compatibility with older projects.
function tkGetVjRosterSheet_(ss) {
  return ss.getSheetByName(TK_VJ_SHEET_NAME) || ss.getSheetByName(TK_LEGACY_VJ_SHEET_NAME);
}


// Cache version checks briefly so open dashboards do not repeatedly hit Spreadsheet metadata.
function tkGetDataVersion_() {
  const cache = CacheService.getScriptCache();
  const key = 'user_data_version_v1';
  const cached = cache.get(key);
  if (cached) return { version: cached };
  try {
    const sheet = tkGetSpreadsheet_().getSheetByName(TK_USER_SHEET_NAME);
    const giftVersion = PropertiesService.getScriptProperties().getProperty('gift_analytics_version') || '0';
    const gameSheet = tkGetSpreadsheet_().getSheetByName(TK_GAME_ROUND_SHEET_NAME);
    const version = (sheet ? sheet.getLastRow() + '_' + sheet.getLastColumn() : '0') + '_' + giftVersion + '_' + (gameSheet ? gameSheet.getLastRow() : 0);
    cache.put(key, version, 20);
    return { version: version };
  } catch (e) { return { version: '0' }; }
}

/** Save session metadata and round statistics. Stable keys make importing the same collection an overwrite. */
function tkSaveGameRoundRecords_(payload, userInfo) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { success: false, message: 'ระบบกำลังบันทึกข้อมูล โปรดลองอีกครั้ง' };
  try {
    payload = payload || {};
    const session = payload.session || {};
    const rounds = Array.isArray(payload.rounds) ? payload.rounds : [];
    if (!session.collectionId || !rounds.length) return { success: false, message: 'ไม่พบเลข Collection หรือข้อมูลรอบเกม' };
    const ss = tkGetSpreadsheet_();
    const sessionHeaders = ['Collection ID','Source File','Game Mode','Room ID','Device Name','Start Time','End Time','Duration','Givers','Session Coins','Round Coins','Unallocated Coins','Uploaded By','Updated At','Game Name','MCA Mode ID','Source System'];
    const roundHeaders = ['Record Key','Collection ID','Source File','Game Mode','Round','MVP','Winner','Round Coins','Cast Details JSON','Result','Over','Defender','Defender Votes','Defender Coins','Attacker','Attacker Votes','Attacker Coins','Like Votes','Comment Votes','Start Time','End Time','Duration','Session Givers','Session Coins','Unallocated Coins','Uploaded By','Updated At','Game Name','MCA Mode ID','Source System'];
    const now = new Date();
    const uploader = (userInfo && (userInfo.displayName || userInfo.username)) || 'System Admin';
    let sessions = ss.getSheetByName(TK_GAME_SESSION_SHEET_NAME);
    if (!sessions) sessions = ss.insertSheet(TK_GAME_SESSION_SHEET_NAME);
    if (sessions.getLastRow() === 0) sessions.getRange(1,1,1,sessionHeaders.length).setValues([sessionHeaders]);
    else if(sessions.getLastColumn()<sessionHeaders.length)sessions.getRange(1,sessions.getLastColumn()+1,1,sessionHeaders.length-sessions.getLastColumn()).setValues([sessionHeaders.slice(sessions.getLastColumn())]);
    let roundSheet = ss.getSheetByName(TK_GAME_ROUND_SHEET_NAME);
    if (!roundSheet) roundSheet = ss.insertSheet(TK_GAME_ROUND_SHEET_NAME);
    if (roundSheet.getLastRow() === 0) roundSheet.getRange(1,1,1,roundHeaders.length).setValues([roundHeaders]);
    else if(roundSheet.getLastColumn()<roundHeaders.length)roundSheet.getRange(1,roundSheet.getLastColumn()+1,1,roundHeaders.length-roundSheet.getLastColumn()).setValues([roundHeaders.slice(roundSheet.getLastColumn())]);
    const sessionRow = [String(session.collectionId),String(session.sourceFile||''),String(session.gameMode||''),String(session.roomId||''),String(session.deviceName||''),String(session.startTime||''),String(session.endTime||''),String(session.duration||''),Number(session.givers)||0,Number(session.sessionCoins)||0,Number(session.roundCoins)||0,Number(session.unallocatedCoins)||0,uploader,now,String(session.gameName||''),String(session.modeId||''),'MCAStar Export'];
    tkUpsertByKey_(sessions, 1, [sessionRow]);
    const roundRows = rounds.map(r => [String(session.collectionId)+'|'+String(r.round),String(session.collectionId),String(session.sourceFile||''),String(session.gameMode||''),String(r.round||''),String(r.mvp||''),String(r.winner||''),Number(r.roundCoins)||0,JSON.stringify(r.castDetails||[]),String(r.result||''),String(r.over||''),String(r.defender||''),Number(r.defenderVotes)||0,Number(r.defenderCoins)||0,String(r.attacker||''),Number(r.attackerVotes)||0,Number(r.attackerCoins)||0,Number(r.likeVotes)||0,Number(r.commentVotes)||0,String(session.startTime||''),String(session.endTime||''),String(session.duration||''),Number(session.givers)||0,Number(session.sessionCoins)||0,Number(session.unallocatedCoins)||0,uploader,now,String(session.gameName||''),String(session.modeId||''),'MCAStar Export']);
    const keepKeys = new Set(roundRows.map(r => String(r[0]))), staleRows=[];
    const previousLast = roundSheet.getLastRow();
    if (previousLast > 1) roundSheet.getRange(2,1,previousLast-1,2).getDisplayValues().forEach((r,i)=>{if(String(r[1])===String(session.collectionId)&&!keepKeys.has(String(r[0])))staleRows.push(i+2);});
    for(let i=staleRows.length-1;i>=0;){let first=staleRows[i],count=1;i--;while(i>=0&&staleRows[i]===first-1){first=staleRows[i];count++;i--;}roundSheet.deleteRows(first,count);}
    tkUpsertByKey_(roundSheet, 1, roundRows);
    tkInvalidateDataVersion_();
    return { success:true, message:'บันทึกเกม '+session.collectionId+' สำเร็จ ('+rounds.length+' รอบ) ข้อมูลเดิมของ Collection นี้ถูกเขียนทับแล้ว', roundCount:rounds.length };
  } catch(e) { return { success:false, message:'บันทึกข้อมูลเกมไม่สำเร็จ: '+e.message }; }
  finally { lock.releaseLock(); }
}

function tkUpsertByKey_(sheet, keyColumn, newRows) {
  if (!newRows.length) return;
  const last = sheet.getLastRow(), existing = new Map();
  if (last > 1) sheet.getRange(2,keyColumn,last-1,1).getDisplayValues().forEach((r,i)=>existing.set(String(r[0]),i+2));
  const updates = new Map(), appends=[];
  newRows.forEach(r=>{const key=String(r[keyColumn-1]);const row=existing.get(key);if(row)updates.set(row,r);else appends.push(r);});
  const rowNums=Array.from(updates.keys()).sort((a,b)=>a-b);
  let i=0;while(i<rowNums.length){let j=i+1;while(j<rowNums.length&&rowNums[j]===rowNums[j-1]+1)j++;sheet.getRange(rowNums[i],1,j-i,newRows[0].length).setValues(rowNums.slice(i,j).map(r=>updates.get(r)));i=j;}
  if(appends.length)sheet.getRange(sheet.getLastRow()+1,1,appends.length,newRows[0].length).setValues(appends);
}

/** Paginated report endpoint: only returns the requested page from the compact round ledger. */
function tkCanonicalGameKind_(gameName, gameMode) {
  const text=(String(gameName||'')+' '+String(gameMode||'')).toLowerCase();
  if(/sticker|\bstk\b|贴纸/.test(text))return 'STK';
  if(/versus|duel|\bpk\b|multi pk|守擂|攻擂/.test(text))return 'PK';
  if(/mvp|voting|specific gift|计票/.test(text))return 'MVP';
  if(/freedom|solo stage/.test(text))return 'Freedom';
  return String(gameMode||gameName||'เกม').trim().slice(0,28)||'เกม';
}

/** Returns a compact, paginated list of logical games, combining multiple MCAStar files. */
function tkGetGameReportGroups_(filters) {
  tkRepairLegacyGameMetadataOnce_();
  filters=filters||{};
  const sheet=tkGetSpreadsheet_().getSheetByName(TK_GAME_ROUND_SHEET_NAME);
  if(!sheet||sheet.getLastRow()<2)return {rows:[],total:0,page:1,pageSize:25,sessionCount:0,roundCount:0,totalCoins:0};
  const date=String(filters.date||'').trim(),nameQuery=String(filters.gameName||'').trim().toLowerCase(),collectionQuery=String(filters.collectionId||'').trim().toLowerCase(),modeQuery=String(filters.gameMode||'').trim().toLowerCase(),vjQuery=String(filters.vj||'').trim().toLowerCase(),selectedTeam=tkNormalizeTeamLabel_(filters.team||'').toLowerCase();
  const page=Math.max(1,Number(filters.page)||1),pageSize=Math.min(100,Math.max(10,Number(filters.pageSize)||25));
  const roster=tkGetVjAndTeamData_().vjList||[],teamByVj=new Map();
  roster.forEach(v=>teamByVj.set(String(v.vj||'').trim().toLowerCase(),tkNormalizeTeamLabel_(v.team)||TK_FALLBACK_TEAM_NAME));
  const all=sheet.getRange(2,1,sheet.getLastRow()-1,Math.max(30,sheet.getLastColumn())).getValues(),groups=new Map();
  all.forEach(r=>{
    const sourceFile=String(r[2]||'').trim();
    const resolvedStart=tkResolveGameTime_(r[19],sourceFile,0);
    const day=tkGameReportDate_(resolvedStart);if(!day||(date&&day!==date))return;
    const collection=String(r[1]||'').trim();if(!collection)return;
    const gameName=String(r[27]||'').trim()||String(r[3]||'').trim()||'เกมไม่ระบุ';
    const gameMode=String(r[3]||'').trim()||'โหมดไม่ระบุ',modeId=String(r[28]||'').trim(),kind=tkCanonicalGameKind_(gameName,gameMode);
    const key=day+'|'+gameName.toLowerCase()+'|'+kind.toLowerCase();
    let cast=[];try{cast=JSON.parse(r[8]||'[]');}catch(ignore){}
    if(!cast.length){if(r[11])cast.push({vj:String(r[11])});if(r[14])cast.push({vj:String(r[14])});}
    const group=groups.get(key)||{groupKey:key,date:day,gameName:gameName,gameKind:kind,gameMode:gameMode,modeId:modeId,sessions:new Map(),vjs:new Set(),teams:new Set(),rounds:0,roundCoins:0};
    let session=group.sessions.get(collection);
    if(!session){const resolvedEnd=tkResolveGameTime_(r[20],sourceFile,1),duration=tkResolveGameDuration_(r[21],resolvedStart,resolvedEnd);session={collectionId:collection,sourceFile:sourceFile,gameName:gameName,gameKind:kind,gameMode:gameMode,modeId:modeId,startTime:resolvedStart,endTime:resolvedEnd,duration:duration,durationHours:tkParseDurationHours_(duration),givers:Number(r[22])||0,sessionCoins:Number(r[23])||0,roundCoins:0,rounds:0,vjs:new Set(),teams:new Set()};group.sessions.set(collection,session);}
    session.rounds++;session.roundCoins+=Number(r[7])||0;group.rounds++;group.roundCoins+=Number(r[7])||0;
    cast.forEach(c=>{const raw=String(c.vj||'').trim();if(!raw)return;const vj=raw.toLowerCase().indexOf('cast ')===0?raw:raw;group.vjs.add(vj);session.vjs.add(vj);const team=teamByVj.get(vj.toLowerCase())||TK_FALLBACK_TEAM_NAME;group.teams.add(team);session.teams.add(team);});
  });
  let rows=Array.from(groups.values()).map(g=>{
    const sessions=Array.from(g.sessions.values()).sort((a,b)=>String(a.startTime).localeCompare(String(b.startTime)));
    g.sessionCount=sessions.length;g.durationHours=sessions.reduce((sum,s)=>sum+s.durationHours,0);g.coins=sessions.reduce((sum,s)=>sum+(s.sessionCoins||s.roundCoins),0);
    g.vjs=Array.from(g.vjs).sort((a,b)=>a.localeCompare(b));g.teams=Array.from(g.teams).sort((a,b)=>a.localeCompare(b));
    g.collectionSearch=(sessions.map(s=>s.collectionId).join(' ')+' '+sessions.map(s=>s.sourceFile).filter(Boolean).join(' ')).toLowerCase();
    delete g.sessions;
    return g;
  });
  rows=rows.filter(g=>{
    const sessionText=(g.sessionCount+' '+g.gameName+' '+g.gameKind+' '+g.gameMode+' '+g.modeId).toLowerCase();
    const vjText=g.vjs.join(' ').toLowerCase(),teamText=g.teams.join(' ').toLowerCase();
    return (!nameQuery||sessionText.includes(nameQuery))&&(!collectionQuery||g.collectionSearch.includes(collectionQuery))&&(!modeQuery||(g.gameMode+' '+g.gameKind+' '+g.modeId).toLowerCase().includes(modeQuery))&&(!vjQuery||vjText.includes(vjQuery))&&(!selectedTeam||teamText.includes(selectedTeam));
  });
  rows.sort((a,b)=>b.date.localeCompare(a.date)||a.gameName.localeCompare(b.gameName));
  rows.forEach(g=>delete g.collectionSearch);
  const sessionCount=rows.reduce((n,g)=>n+g.sessionCount,0),roundCount=rows.reduce((n,g)=>n+g.rounds,0),totalCoins=rows.reduce((n,g)=>n+g.coins,0),offset=(page-1)*pageSize;
  return {rows:rows.slice(offset,offset+pageSize),total:rows.length,page:page,pageSize:pageSize,sessionCount:sessionCount,roundCount:roundCount,totalCoins:totalCoins,gameCount:rows.length};
}

/** On-demand drill-down for a merged game row; lists each source file/collection once. */
function tkGetGameGroupSessionDetails_(filters) {
  filters=filters||{};const date=String(filters.date||'').trim(),gameName=String(filters.gameName||'').trim().toLowerCase(),kind=String(filters.gameKind||'').trim().toLowerCase(),teamFilter=tkNormalizeTeamLabel_(filters.team||'').toLowerCase();
  const sheet=tkGetSpreadsheet_().getSheetByName(TK_GAME_ROUND_SHEET_NAME);if(!sheet||sheet.getLastRow()<2)return {rows:[]};
  const roster=tkGetVjAndTeamData_().vjList||[],teamByVj=new Map();roster.forEach(v=>teamByVj.set(String(v.vj||'').trim().toLowerCase(),tkNormalizeTeamLabel_(v.team)||TK_FALLBACK_TEAM_NAME));
  const sessions=new Map();sheet.getRange(2,1,sheet.getLastRow()-1,Math.max(30,sheet.getLastColumn())).getValues().forEach(r=>{
    const sourceFile=String(r[2]||'').trim(),startTime=tkResolveGameTime_(r[19],sourceFile,0),endTime=tkResolveGameTime_(r[20],sourceFile,1),duration=tkResolveGameDuration_(r[21],startTime,endTime);
    const day=tkGameReportDate_(startTime),collection=String(r[1]||'').trim(),name=String(r[27]||'').trim()||String(r[3]||'').trim()||'เกมไม่ระบุ',mode=String(r[3]||'').trim()||'โหมดไม่ระบุ';
    if(day!==date||name.toLowerCase()!==gameName||tkCanonicalGameKind_(name,mode).toLowerCase()!==kind||!collection)return;
    let cast=[];try{cast=JSON.parse(r[8]||'[]');}catch(ignore){}if(!cast.length){if(r[11])cast.push({vj:String(r[11])});if(r[14])cast.push({vj:String(r[14])});}
    const id=collection,row=sessions.get(id)||{collectionId:id,sourceFile:sourceFile,gameName:name,gameMode:mode,modeId:String(r[28]||''),startTime:startTime,endTime:endTime,duration:duration,durationHours:tkParseDurationHours_(duration),givers:Number(r[22])||0,sessionCoins:Number(r[23])||0,roundCoins:0,rounds:0,vjSet:new Set(),teamSet:new Set()};
    row.rounds++;row.roundCoins+=Number(r[7])||0;cast.forEach(c=>{const v=String(c.vj||'').trim();if(v){row.vjSet.add(v);row.teamSet.add(teamByVj.get(v.toLowerCase())||TK_FALLBACK_TEAM_NAME);}});sessions.set(id,row);
  });
  let rows=Array.from(sessions.values()).map(s=>({collectionId:s.collectionId,sourceFile:s.sourceFile,gameName:s.gameName,gameMode:s.gameMode,modeId:s.modeId,startTime:s.startTime,endTime:s.endTime,duration:s.duration,durationHours:s.durationHours,givers:s.givers,sessionCoins:s.sessionCoins,roundCoins:s.roundCoins,rounds:s.rounds,vjs:Array.from(s.vjSet).sort(),teams:Array.from(s.teamSet).sort()}));
  if(teamFilter)rows=rows.filter(s=>s.teams.some(t=>t.toLowerCase()===teamFilter));
  rows.sort((a,b)=>String(a.startTime).localeCompare(String(b.startTime)));
  return {rows:rows,total:rows.length};
}

function tkGetGameRoundReport_(filters) {
  filters=filters||{}; const sheet=tkGetSpreadsheet_().getSheetByName(TK_GAME_ROUND_SHEET_NAME);
  if(!sheet||sheet.getLastRow()<2)return {rows:[],total:0,page:1,pageSize:50};
  const all=sheet.getRange(2,1,sheet.getLastRow()-1,30).getValues();
  const collection=String(filters.collectionId||'').toLowerCase(), gameName=String(filters.gameName||'').toLowerCase(), mode=String(filters.gameMode||'').toLowerCase(), modeId=String(filters.modeId||'').toLowerCase(), vj=String(filters.vj||'').toLowerCase(), day=String(filters.date||'').trim();
  const rows=all.filter(r=>{const stamp=tkResolveGameTime_(r[19],r[2],0),rowDay=tkGameReportDate_(stamp);return (!collection||String(r[1]).toLowerCase().includes(collection))&&(!gameName||String(r[27]||'').toLowerCase().includes(gameName))&&(!mode||String(r[3]+' '+r[28]).toLowerCase().includes(mode))&&(!modeId||String(r[28]||'').toLowerCase().includes(modeId))&&(!vj||String(r[5]+' '+r[6]+' '+r[8]+' '+r[11]+' '+r[14]).toLowerCase().includes(vj))&&(!day||rowDay===day);}).map(r=>({key:r[0],collectionId:r[1],sourceFile:r[2],gameMode:r[3],round:r[4],mvp:r[5],winner:r[6],roundCoins:Number(r[7])||0,castDetails:r[8],result:r[9],over:r[10],defender:r[11],defenderVotes:r[12],defenderCoins:r[13],attacker:r[14],attackerVotes:r[15],attackerCoins:r[16],likeVotes:r[17],commentVotes:r[18],startTime:tkResolveGameTime_(r[19],r[2],0),sessionDate:tkGameReportDate_(tkResolveGameTime_(r[19],r[2],0)),endTime:tkResolveGameTime_(r[20],r[2],1),duration:tkResolveGameDuration_(r[21],tkResolveGameTime_(r[19],r[2],0),tkResolveGameTime_(r[20],r[2],1)),sessionGivers:r[22],sessionCoins:r[23],unallocatedCoins:r[24],gameName:r[27],modeId:r[28],sourceSystem:r[29]}));
  // Newest game day first, while keeping higher round numbers at the top inside each game.
  rows.sort((a,b)=>String(b.startTime).localeCompare(String(a.startTime))||Number(b.round)-Number(a.round));
  const page=Math.max(1,Number(filters.page)||1),pageSize=Math.min(100,Math.max(20,Number(filters.pageSize)||50));
  return {rows:rows.slice((page-1)*pageSize,page*pageSize),total:rows.length,page:page,pageSize:pageSize,gameCount:new Set(rows.map(r=>String(r.collectionId))).size,totalCoins:rows.reduce((sum,r)=>sum+r.roundCoins,0)};
}

/** Session dashboard for the PK/MVP view: VJ totals, round history, top gifters and gifts. */
function tkGetGameSessionReport_(collectionId) {
  const id=String(collectionId||'').trim(); if(!id)return {success:false,message:'กรุณาระบุ Collection ID'};
  const ss=tkGetSpreadsheet_(), sessionSheet=ss.getSheetByName(TK_GAME_SESSION_SHEET_NAME), roundSheet=ss.getSheetByName(TK_GAME_ROUND_SHEET_NAME);
  if(!sessionSheet||!roundSheet)return {success:false,message:'ยังไม่มีข้อมูลเกมในระบบ'};
  let session=null;
  if(sessionSheet.getLastRow()>1){const rows=sessionSheet.getRange(2,1,sessionSheet.getLastRow()-1,17).getValues();for(let i=0;i<rows.length;i++){if(String(rows[i][0])===id){const r=rows[i],start=tkResolveGameTime_(r[5],r[1],0),end=tkResolveGameTime_(r[6],r[1],1);session={collectionId:r[0],sourceFile:r[1],gameMode:r[2],roomId:r[3],deviceName:r[4],startTime:start,endTime:end,duration:tkResolveGameDuration_(r[7],start,end),givers:Number(r[8])||0,sessionCoins:Number(r[9])||0,roundCoins:Number(r[10])||0,unallocatedCoins:Number(r[11])||0,gameName:r[14],modeId:r[15],sourceSystem:r[16]};break;}}}
  if(!session)return {success:false,message:'ไม่พบ Collection '+id};
  const rounds=[]; const rankMap={};
  if(roundSheet.getLastRow()>1){const rows=roundSheet.getRange(2,1,roundSheet.getLastRow()-1,30).getValues();rows.forEach(r=>{if(String(r[1])!==id)return;let cast=[];try{cast=JSON.parse(r[8]||'[]');}catch(e){}const start=tkResolveGameTime_(r[19],r[2],0),end=tkResolveGameTime_(r[20],r[2],1),round={collectionId:r[1],sourceFile:r[2],gameMode:r[3],round:r[4],mvp:r[5],winner:r[6],roundCoins:Number(r[7])||0,castDetails:cast,result:r[9],over:r[10],defender:r[11],defenderVotes:Number(r[12])||0,defenderCoins:Number(r[13])||0,attacker:r[14],attackerVotes:Number(r[15])||0,attackerCoins:Number(r[16])||0,likeVotes:Number(r[17])||0,commentVotes:Number(r[18])||0,startTime:start,duration:tkResolveGameDuration_(r[21],start,end),gameName:r[27],modeId:r[28],sourceSystem:r[29]};rounds.push(round);cast.forEach(c=>{const name=String(c.vj||'').trim();if(!name)return;const k=name.toLowerCase();if(!rankMap[k])rankMap[k]={vj:name,coins:0,rounds:0,mvpCount:0};rankMap[k].coins+=Number(c.coins)||0;rankMap[k].rounds++;if(String(round.mvp||'').toLowerCase()===k)rankMap[k].mvpCount++;});});}
  rounds.sort((a,b)=>Number(b.round)-Number(a.round));
  const rankings=Object.keys(rankMap).map(k=>rankMap[k]).sort((a,b)=>b.coins-a.coins);
  const gifts={},gifters={},roundMap=new Map();
  rounds.forEach(r=>{r.gifts=[];r.topGifters=[];roundMap.set(String(r.round),r);});
  const giftSheet=ss.getSheetByName(TK_GIFT_DETAIL_SHEET_NAME);
  if(giftSheet&&giftSheet.getLastRow()>1){giftSheet.getRange(2,1,giftSheet.getLastRow()-1,14).getValues().forEach(r=>{if(String(r[11])!==id)return;const giftName=String(r[7]||'').trim(),giver=String(r[4]||'').trim(),tiktokId=String(r[5]||'').replace(/^@/,'').trim(),coins=Number(r[10])||0,qty=Number(r[8])||0,round=String(r[2]||'');if(giftName){if(!gifts[giftName])gifts[giftName]={name:giftName,quantity:0,coins:0};gifts[giftName].quantity+=qty;gifts[giftName].coins+=coins;}if(giver){if(!gifters[giver])gifters[giver]={name:giver,tiktokId:tiktokId,coins:0,gifts:0};if(!gifters[giver].tiktokId&&tiktokId)gifters[giver].tiktokId=tiktokId;gifters[giver].coins+=coins;gifters[giver].gifts+=qty;}const target=roundMap.get(round);if(target){if(!target._gifts)target._gifts={};if(!target._gifters)target._gifters={};if(giftName){if(!target._gifts[giftName])target._gifts[giftName]={name:giftName,quantity:0,coins:0};target._gifts[giftName].quantity+=qty;target._gifts[giftName].coins+=coins;}if(giver){if(!target._gifters[giver])target._gifters[giver]={name:giver,tiktokId:tiktokId,coins:0,gifts:0};if(!target._gifters[giver].tiktokId&&tiktokId)target._gifters[giver].tiktokId=tiktokId;target._gifters[giver].coins+=coins;target._gifters[giver].gifts+=qty;}}});}
  rounds.forEach(r=>{r.gifts=Object.keys(r._gifts||{}).map(k=>r._gifts[k]).sort((a,b)=>b.coins-a.coins);r.topGifters=Object.keys(r._gifters||{}).map(k=>r._gifters[k]).sort((a,b)=>b.coins-a.coins).slice(0,30);delete r._gifts;delete r._gifters;});
  const defendRounds=rounds.filter(r=>r.defender),attackRounds=rounds.filter(r=>r.attacker);
  const winsFor=(list,role)=>list.filter(r=>{const result=String(r.winner||r.result||'').toLowerCase();const name=String(r[role]||'').toLowerCase();return (name&&result.includes(name))||(/defender|守擂方/.test(result)&&role==='defender')||(/attacker|攻擂方/.test(result)&&role==='attacker');}).length;
  return {success:true,session:session,rounds:rounds,rankings:rankings,totalRounds:rounds.length,defendingRounds:defendRounds.length,defendingWins:winsFor(defendRounds,'defender'),attackingRounds:attackRounds.length,attackingWins:winsFor(attackRounds,'attacker'),gifts:Object.keys(gifts).map(k=>gifts[k]).sort((a,b)=>b.coins-a.coins),topGifters:Object.keys(gifters).map(k=>gifters[k]).sort((a,b)=>b.coins-a.coins).slice(0,30)};
}

/** MCAStar-style Dashboard: aggregate only, so the browser never downloads game ledgers. */
function tkGetMcaDashboardReport_(startDate, endDate) {
  tkRepairLegacyGameMetadataOnce_();
  const start=String(startDate||'').trim(), end=String(endDate||'').trim();
  const ss=tkGetSpreadsheet_(), sessionsSheet=ss.getSheetByName(TK_GAME_SESSION_SHEET_NAME), roundsSheet=ss.getSheetByName(TK_GAME_ROUND_SHEET_NAME);
  if(!sessionsSheet||sessionsSheet.getLastRow()<2)return {daily:[],creators:[],modes:[],totals:{sessions:0,rounds:0,coins:0,unallocated:0}};
  const cache=CacheService.getScriptCache(), version=PropertiesService.getScriptProperties().getProperty('game_report_version')||String(roundsSheet?roundsSheet.getLastRow():0);
  const key='mca_dashboard_v1_'+version+'_'+sessionsSheet.getLastRow()+'_'+(roundsSheet?roundsSheet.getLastRow():0)+'_'+start+'_'+end;
  const hit=cache.get(key);if(hit){try{return JSON.parse(hit);}catch(ignore){}}
  const sessionRows=sessionsSheet.getRange(2,1,sessionsSheet.getLastRow()-1,Math.max(17,sessionsSheet.getLastColumn())).getValues();
  const sessions=new Map(), daily=new Map(), modes=new Map();let totalCoins=0,unallocated=0;
  sessionRows.forEach(r=>{
    const sourceFile=String(r[1]||'').trim(),startTime=tkResolveGameTime_(r[5],sourceFile,0),endTime=tkResolveGameTime_(r[6],sourceFile,1),duration=tkResolveGameDuration_(r[7],startTime,endTime);
    const day=tkGameReportDate_(startTime);if(!day||(start&&day<start)||(end&&day>end))return;
    const id=String(r[0]||'');if(!id)return;
    const coins=Number(r[9])||0, ua=Number(r[11])||0, mode=String(r[14]||'').trim()||String(r[2]||'').trim()||'ไม่ระบุเกม', gameMode=String(r[2]||'').trim()||'ไม่ระบุโหมด', modeId=String(r[15]||'').trim();
    const s={id:id,day:day,coins:coins,unallocated:ua,mode:mode,modeId:modeId,gameMode:gameMode,sourceFile:sourceFile,startTime:startTime,endTime:endTime,duration:duration};sessions.set(id,s);
    const hours=tkParseDurationHours_(duration);
    const d=daily.get(day)||{date:day,sessions:0,rounds:0,coins:0,unallocated:0,hours:0};d.sessions++;d.coins+=coins;d.unallocated+=ua;d.hours+=hours;daily.set(day,d);
    const mk=mode.toLowerCase()+'|'+gameMode.toLowerCase()+'|'+modeId.toLowerCase(),m=modes.get(mk)||{name:mode,gameMode:gameMode,modeId:modeId,sessions:0,rounds:0,coins:0,hours:0};m.sessions++;m.coins+=coins;m.hours+=hours;modes.set(mk,m);
    totalCoins+=coins;unallocated+=ua;
  });
  const creators=new Map();let roundCount=0;
  if(roundsSheet&&roundsSheet.getLastRow()>1){
    const width=Math.max(30,roundsSheet.getLastColumn());
    roundsSheet.getRange(2,1,roundsSheet.getLastRow()-1,width).getValues().forEach(r=>{
      const s=sessions.get(String(r[1]||''));if(!s)return;
      roundCount++;const d=daily.get(s.day);if(d)d.rounds++;
      const mk=s.mode.toLowerCase()+'|'+s.gameMode.toLowerCase()+'|'+s.modeId.toLowerCase(),m=modes.get(mk);if(m)m.rounds++;
      let cast=[];try{cast=JSON.parse(r[8]||'[]');}catch(ignore){}
      cast.forEach(c=>{const name=String(c.vj||'').trim()||'Unallocated',k=name.toLowerCase(),entry=creators.get(k)||{name:name,coins:0,rounds:0};entry.coins+=Number(c.coins)||0;entry.rounds++;creators.set(k,entry);});
    });
  }
  const dailyRows=Array.from(daily.values()).sort((a,b)=>a.date.localeCompare(b.date));let running=0;dailyRows.forEach(d=>{running+=d.coins;d.cumulative=running;});
  const modeRows=Array.from(modes.values()).sort((a,b)=>b.coins-a.coins), creatorRows=Array.from(creators.values()).sort((a,b)=>b.coins-a.coins);
  const totalHours=Array.from(daily.values()).reduce((sum,d)=>sum+d.hours,0);
  const result={daily:dailyRows,creators:creatorRows,modes:modeRows,totals:{sessions:sessions.size,rounds:roundCount,coins:totalCoins,unallocated:unallocated,hours:totalHours}};
  try{cache.put(key,JSON.stringify(result),90);}catch(ignore){}
  return result;
}

/** Session dates follow MCA reports: use recording start day (UTC), without splitting sessions. */
function tkGameReportDate_(value){
  if(value instanceof Date&&!isNaN(value.getTime()))return Utilities.formatDate(value,'UTC','yyyy-MM-dd');
  const text=String(value||'').trim(),match=text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  return match?match[1]+'-'+('0'+match[2]).slice(-2)+'-'+('0'+match[3]).slice(-2):'';
}

/** Recover legacy report timestamps if old imports stored the Summary Report header text.
 * MCAStar filenames use China time (UTC+8); the workbook stores these values in UTC. */
function tkResolveGameTime_(value,sourceFile,which){
  if(value instanceof Date&&!isNaN(value.getTime()))return Utilities.formatDate(value,'UTC','yyyy-MM-dd HH:mm:ss');
  const text=String(value||'').trim();
  if(/^\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\d{1,2}:\d{2}/.test(text))return text;
  const re=/(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2})[_:](\d{2})[_:](\d{2})/g,matches=[];let m;
  while((m=re.exec(String(sourceFile||'')))!==null)matches.push(m);
  const stamp=matches[which?1:0];if(!stamp)return '';
  const utc=Date.UTC(Number(stamp[1]),Number(stamp[2])-1,Number(stamp[3]),Number(stamp[4])-8,Number(stamp[5]),Number(stamp[6]));
  return Utilities.formatDate(new Date(utc),'UTC','yyyy-MM-dd HH:mm:ss');
}

function tkResolveGameDuration_(value,startTime,endTime){
  const text=String(value||'').trim();if(/\d/.test(text)&&!/start time|end time|duration/i.test(text))return text;
  const start=Date.parse(String(startTime||'').replace(' ','T')+'Z'),end=Date.parse(String(endTime||'').replace(' ','T')+'Z');
  if(!isFinite(start)||!isFinite(end)||end<start)return '';
  return ((end-start)/3600000).toFixed(1)+'h';
}

/** One-time safe backfill for old imports: repair only invalid time labels and missing Result values. */
function tkRepairLegacyGameMetadataOnce_(){
  const props=PropertiesService.getScriptProperties(),propertyKey='legacy_game_metadata_repaired_v1';
  if(props.getProperty(propertyKey))return;
  const lock=LockService.getScriptLock();if(!lock.tryLock(5000))return;
  try{
    if(props.getProperty(propertyKey))return;
    const ss=tkGetSpreadsheet_(),sessions=ss.getSheetByName(TK_GAME_SESSION_SHEET_NAME),rounds=ss.getSheetByName(TK_GAME_ROUND_SHEET_NAME),gifts=ss.getSheetByName(TK_GIFT_DETAIL_SHEET_NAME),giftStats=new Map(),roundStats=new Map();let changed=false;
    // Restore exact session coins and distinct senders from the stored gift ledger when available.
    if(gifts&&gifts.getLastRow()>1)gifts.getRange(2,1,gifts.getLastRow()-1,14).getValues().forEach(r=>{const id=String(r[11]||'').trim();if(!id)return;const x=giftStats.get(id)||{coins:0,senders:new Set()};x.coins+=Number(r[10])||0;const sender=String(r[5]||r[4]||'').replace(/^@/,'').trim().toLowerCase();if(sender)x.senders.add(sender);giftStats.set(id,x);});
    if(rounds&&rounds.getLastRow()>1)rounds.getRange(2,1,rounds.getLastRow()-1,30).getValues().forEach(r=>{const id=String(r[1]||'').trim();if(!id)return;const x=roundStats.get(id)||{coins:0};x.coins+=Number(r[7])||0;roundStats.set(id,x);});
    const sessionStats=new Map();
    if(sessions&&sessions.getLastRow()>1){
      const count=sessions.getLastRow()-1,rows=sessions.getRange(2,1,count,17).getValues(),meta=rows.map(r=>{
        const id=String(r[0]||''),start=tkResolveGameTime_(r[5],r[1],0),end=tkResolveGameTime_(r[6],r[1],1),duration=tkResolveGameDuration_(r[7],start,end),roundCoins=roundStats.get(id)?.coins||Number(r[10])||0,gift=giftStats.get(id),sessionCoins=Number(r[9])||((gift&&gift.coins)||roundCoins),givers=Number(r[8])||((gift&&gift.senders.size)||0),unallocated=Number(r[11])||Math.max(0,sessionCoins-roundCoins);
        if(start&&start!==String(r[5]||''))changed=true;if(end&&end!==String(r[6]||''))changed=true;if(duration&&duration!==String(r[7]||''))changed=true;
        if(givers!==Number(r[8])||sessionCoins!==Number(r[9])||roundCoins!==Number(r[10])||unallocated!==Number(r[11]))changed=true;
        sessionStats.set(id,{givers:givers,sessionCoins:sessionCoins,roundCoins:roundCoins,unallocatedCoins:unallocated});
        return [start||r[5],end||r[6],duration||r[7],givers,sessionCoins,roundCoins,unallocated];
      });
      sessions.getRange(2,6,count,7).setValues(meta);
    }
    if(rounds&&rounds.getLastRow()>1){
      const count=rounds.getLastRow()-1,rows=rounds.getRange(2,1,count,30).getValues(),results=[],times=[],sessionMetrics=[];
      rows.forEach(r=>{const id=String(r[1]||''),start=tkResolveGameTime_(r[19],r[2],0),end=tkResolveGameTime_(r[20],r[2],1),duration=tkResolveGameDuration_(r[21],start,end),result=String(r[9]||'').trim()||String(r[6]||'').trim(),stats=sessionStats.get(id)||{};if(result!==String(r[9]||''))changed=true;if((start&&start!==String(r[19]||''))||(end&&end!==String(r[20]||''))||(duration&&duration!==String(r[21]||'')))changed=true;results.push([result]);times.push([start||r[19],end||r[20],duration||r[21]]);sessionMetrics.push([stats.givers===undefined?r[22]:stats.givers,stats.sessionCoins===undefined?r[23]:stats.sessionCoins,stats.unallocatedCoins===undefined?r[24]:stats.unallocatedCoins]);});
      rounds.getRange(2,10,count,1).setValues(results);rounds.getRange(2,20,count,3).setValues(times);rounds.getRange(2,23,count,3).setValues(sessionMetrics);
    }
    props.setProperty(propertyKey,new Date().toISOString());if(changed)tkInvalidateDataVersion_();
  }finally{lock.releaseLock();}
}

/** Convert MCA duration text (e.g. 1.5h, 1h 30m, HH:mm:ss) to decimal hours. */
function tkParseDurationHours_(value){
  if(typeof value==='number'&&isFinite(value))return value>0&&value<1?value*24:Math.max(0,value);
  const text=String(value||'').trim().toLowerCase();if(!text)return 0;
  const clock=text.match(/^(\d+):(\d{1,2})(?::(\d{1,2}))?$/);
  if(clock)return Number(clock[1])+(Number(clock[2])||0)/60+(Number(clock[3])||0)/3600;
  let hours=0,matched=false,m;
  const re=/(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes|s|sec|secs|second|seconds)/g;
  while((m=re.exec(text))!==null){matched=true;const n=Number(m[1]);if(/^h/.test(m[2]))hours+=n;else if(/^m/.test(m[2]))hours+=n/60;else hours+=n/3600;}
  if(matched)return hours;
  const numeric=Number(text.replace(/,/g,''));return isFinite(numeric)&&numeric>0?(numeric<1?numeric*24:numeric):0;
}

/** On-demand creator drill-down: returns only matching sessions, paginated. */
function tkGetMcaCreatorSessionReport_(creatorName,startDate,endDate,page,pageSize){
  const selected=String(creatorName||'').trim();if(!selected)return {rows:[],total:0,page:1,pageSize:50};
  page=Math.max(1,Number(page)||1);pageSize=Math.min(100,Math.max(20,Number(pageSize)||50));
  const ss=tkGetSpreadsheet_(),sh=ss.getSheetByName(TK_GAME_ROUND_SHEET_NAME);if(!sh||sh.getLastRow()<2)return {rows:[],total:0,page:page,pageSize:pageSize};
  const start=String(startDate||''),end=String(endDate||''),selectedKey=selected.toLowerCase(),groups=new Map();
  sh.getRange(2,1,sh.getLastRow()-1,Math.max(30,sh.getLastColumn())).getValues().forEach(r=>{
    const day=tkGameReportDate_(tkResolveGameTime_(r[19],String(r[2]||''),0));if((start&&day<start)||(end&&day>end))return;
    let cast=[];try{cast=JSON.parse(r[8]||'[]');}catch(ignore){}
    const person=cast.find(c=>String(c.vj||'').trim().toLowerCase()===selectedKey);if(!person)return;
    const id=String(r[1]||''),entry=groups.get(id)||{collectionId:id,date:day,gameName:String(r[27]||'').trim()||String(r[3]||'').trim()||'ไม่ระบุเกม',gameMode:String(r[3]||''),modeId:String(r[28]||''),rounds:0,coins:0,sourceFile:String(r[2]||'')};
    entry.rounds++;entry.coins+=Number(person.coins)||0;groups.set(id,entry);
  });
  const rows=Array.from(groups.values()).sort((a,b)=>b.date.localeCompare(a.date)||String(b.collectionId).localeCompare(a.collectionId)),offset=(page-1)*pageSize;
  return {rows:rows.slice(offset,offset+pageSize),total:rows.length,page:page,pageSize:pageSize};
}

function tkInvalidateDataVersion_() {
  const cache = CacheService.getScriptCache();
  cache.remove('user_data_version_v1');
  cache.remove('vj_team_roster_v1');
  cache.remove('vj_team_roster_v2');
  cache.remove('vj_team_roster_v3');
  PropertiesService.getScriptProperties().setProperty('game_report_version',String(Date.now()));
}

function tkGetDateStr_(d) {
  try {
    const date = d ? new Date(d) : new Date();
    if (isNaN(date.getTime())) return '';
    // ลบเวลาออก 8 ชั่วโมง เพื่อให้เวลา 00:00 - 07:59 น. ตกเป็นของวันทำการเดิม
    const opDate = new Date(date.getTime() - (8 * 60 * 60 * 1000));
    const day = String(opDate.getDate()).padStart(2, '0');
    const month = String(opDate.getMonth() + 1).padStart(2, '0');
    const year = opDate.getFullYear();
    return day + '/' + month + '/' + year;
  } catch (e) {
    return '';
  }
}

function tkGetDateTimeStr_(d) {
  try {
    const date = d ? new Date(d) : new Date();
    if (isNaN(date.getTime())) return '';
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const year = date.getFullYear();
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    return day + '/' + month + '/' + year + ' ' + hours + ':' + minutes + ':' + seconds;
  } catch (e) {
    return '';
  }
}

function tkParseInputDate_(dateStr) {
  if (!dateStr) return new Date();
  if (typeof dateStr === 'string' && dateStr.match(/^\d{4}-\d{2}-\d{2}$/)) {
    const parts = dateStr.split('-');
    const now = new Date();
    // ตั้งค่าเวลาเป็น 08:00 น. เพื่อให้ตรงตามรอบวันทำการที่เลือก
    return new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10), 8, 0, 0);
  }
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? new Date() : d;
}

// Resolve close VJ spelling variants to the canonical roster name. Threshold avoids guessing on unrelated names.
function tkLevenshteinDistance_(a, b) {
  a = String(a || '').toLowerCase().replace(/[^a-z0-9\u0E00-\u0E7F]/g, '');
  b = String(b || '').toLowerCase().replace(/[^a-z0-9\u0E00-\u0E7F]/g, '');
  const dp = Array.from({length: b.length + 1}, (_, i) => [i]);
  for (let j = 0; j <= a.length; j++) dp[0][j] = j;
  for (let i = 1; i <= b.length; i++) for (let j = 1; j <= a.length; j++)
    dp[i][j] = Math.min(dp[i-1][j] + 1, dp[i][j-1] + 1, dp[i-1][j-1] + (b[i-1] === a[j-1] ? 0 : 1));
  return dp[b.length][a.length];
}

function tkNormalizeVjName_(rawVj, knownVjs) {
  if (!rawVj || !rawVj.toString().trim()) return '-';
  let str = rawVj.toString().trim();

  if (str.toLowerCase().includes('nickname') || str.toLowerCase().includes('cast 1') || str.includes('主播')) {
    if (str.includes('/') && (str.includes('nickname') || str.includes('cast'))) return '-';
  }

  let clean = str.replace(/^(Z[-_]?|VJ[-_]?|MC[-_]?|主播\d*[-_]?|Cast\d*[-_]?|(?:[A-Z]|10[368])[-_])/i, '').trim();
  if (!clean) clean = str;

  if (knownVjs && Array.isArray(knownVjs) && knownVjs.length > 0) {
    for (let kv of knownVjs) {
      if (!kv || !kv.vj) continue;
      const sysVj = kv.vj.trim();
      if (clean.toLowerCase() === sysVj.toLowerCase() || str.toLowerCase() === sysVj.toLowerCase()) {
        return sysVj;
      }
      const cleanLower = clean.toLowerCase(), sysLower = sysVj.toLowerCase();
      if (cleanLower.includes(sysLower) || sysLower.includes(cleanLower)) return sysVj;
      const distance = tkLevenshteinDistance_(cleanLower, sysLower);
      const threshold = Math.max(1, Math.floor(Math.max(cleanLower.length, sysLower.length) * 0.2));
      if (distance <= threshold) return sysVj;
    }
  }

  return clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase();
}

function tkExtractTikTokId_(text) {
  if (!text) return '';
  let str = text.toString().trim();

  const urlMatch = str.match(/tiktok\.com\/@([a-zA-Z0-9_\.\-]+)/i);
  if (urlMatch && urlMatch[1]) {
    return urlMatch[1].replace(/[\/\?#].*$/, '').trim();
  }

  const handleMatch = str.match(/@([a-zA-Z0-9_\.\-]+)/);
  if (handleMatch && handleMatch[1]) {
    return handleMatch[1].replace(/[\/\?#].*$/, '').trim();
  }

  if (str.includes('tiktok.com')) {
    let clean = str.replace(/^https?:\/\//i, '').replace(/[\?#].*$/, '');
    let parts = clean.split('/').filter(Boolean);
    for (let p of parts) {
      if (p.startsWith('@')) {
        return p.substring(1).trim();
      }
    }
  }

  let cleaned = str.split(/[\?\s\/,]/)[0].replace(/^@/, '').trim();
  return cleaned;
}

function tkParseDateTimeAD_(input) {
  if (!input) return { dateStr: '', timestamp: 0, opDateStr: '' };
  
  if (input instanceof Date) {
    if (!isNaN(input.getTime())) {
      return {
        dateStr: tkGetDateTimeStr_(input),
        opDateStr: tkGetDateStr_(input),
        timestamp: input.getTime()
      };
    }
    return { dateStr: '', timestamp: 0, opDateStr: '' };
  }

  let str = input.toString().trim();
  
  const match = str.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (match) {
    const day = parseInt(match[1], 10);
    const month = parseInt(match[2], 10);
    let year = parseInt(match[3], 10);
    if (year > 2400) year -= 543;
    
    const hours = match[4] ? parseInt(match[4], 10) : 0;
    const minutes = match[5] ? parseInt(match[5], 10) : 0;
    const seconds = match[6] ? parseInt(match[6], 10) : 0;

    const d = new Date(year, month - 1, day, hours, minutes, seconds);
    const dayStr = String(day).padStart(2, '0');
    const monthStr = String(month).padStart(2, '0');
    const timePart = match[4] ? ' ' + String(hours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0') + ':' + String(seconds).padStart(2, '0') : '';
    
    return {
      dateStr: dayStr + '/' + monthStr + '/' + year + timePart,
      opDateStr: tkGetDateStr_(d),
      timestamp: d.getTime()
    };
  }

  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    return {
      dateStr: tkGetDateTimeStr_(d),
      opDateStr: tkGetDateStr_(d),
      timestamp: d.getTime()
    };
  }

  return { dateStr: str, opDateStr: str.split(' ')[0], timestamp: 0 };
}

function tkSanitizeDateStr_(input) {
  if (!input) return '';
  const info = tkParseDateTimeAD_(input);
  return info.opDateStr || (info.dateStr ? info.dateStr.split(' ')[0] : '');
}

function tkRecordLog_(role, stageName, action, details, ip, device, status) {
  try {
    const ss = tkGetSpreadsheet_();
    let sheet = ss.getSheetByName(TK_LOG_SHEET_NAME);
    
    if (!sheet) {
      sheet = ss.insertSheet(TK_LOG_SHEET_NAME);
      sheet.appendRow(['Timestamp', 'Role', 'Stage Name', 'Action / Event', 'Details', 'IP', 'Device', 'Details / Status']);
      sheet.getRange(1, 1, 1, 8).setFontWeight('bold').setBackground('#e5e7eb');
    }
    
    sheet.appendRow([
      new Date(),
      role || 'GUEST',
      stageName || 'Visitor',
      action || 'EVENT',
      details || '-',
      ip || 'Unknown IP',
      device || 'Browser',
      status || 'SUCCESS'
    ]);
  } catch (e) {
    Logger.log('Error log: ' + e.message);
  }
}

function tkGetLogData_() {
  try {
    const ss = tkGetSpreadsheet_();
    const sheet = ss.getSheetByName(TK_LOG_SHEET_NAME);
    if (!sheet) return [];
    
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return [];
    
    const logs = [];
    for (let i = data.length - 1; i >= 1; i--) {
      const row = data[i];
      if (row[0]) {
        logs.push({
          timestamp: row[0] ? new Date(row[0]).toLocaleString('th-TH') : '',
          role: row[1] ? row[1].toString().trim() : '-',
          stageName: row[2] ? row[2].toString().trim() : '-',
          action: row[3] ? row[3].toString().trim() : '-',
          details: row[4] ? row[4].toString().trim() : '-',
          ip: row[5] ? row[5].toString().trim() : '-',
          device: row[6] ? row[6].toString().trim() : '-',
          status: row[7] ? row[7].toString().trim() : '-'
        });
      }
    }
    return logs;
  } catch (e) {
    return [];
  }
}


function tkLogClientEvent_(role, stageName, action, details, clientInfo) {
  const ip = clientInfo ? clientInfo.ip : 'Unknown IP';
  const device = clientInfo ? clientInfo.device : 'Unknown Device';
  tkRecordLog_(role, stageName, action, details, ip, device, 'SUCCESS');
  return { success: true };
}

function tkGetUploaderList_() {
  try {
    const ss = tkGetSpreadsheet_();
    const uploadersSet = new Set();

    const adminSheet = ss.getSheetByName(TK_ADMIN_SHEET_NAME);
    if (adminSheet) {
      const adminData = adminSheet.getDataRange().getValues();
      for (let i = 1; i < adminData.length; i++) {
        const name = adminData[i][2] ? adminData[i][2].toString().trim() : (adminData[i][0] ? adminData[i][0].toString().trim() : '');
        if (name) uploadersSet.add(name);
      }
    }

    const vjSheet = tkGetVjRosterSheet_(ss);
    if (vjSheet) {
      const vjData = vjSheet.getDataRange().getValues();
      for (let i = 1; i < vjData.length; i++) {
        const name = vjData[i][1] ? vjData[i][1].toString().trim() : '';
        if (name) uploadersSet.add(name);
      }
    }

    if (uploadersSet.size === 0) uploadersSet.add('System Admin');
    return Array.from(uploadersSet).sort();
  } catch (e) {
    return ['System Admin'];
  }
}

function tkNormalizeTeamLabel_(value) {
  return String(value || '').trim().replace(/\s+/g, ' ').replace(/\s*-\s*/g, '-');
}

function tkGetVjAndTeamData_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get('vj_team_roster_v3');
  if (cached) { try { return JSON.parse(cached); } catch (ignore) {} }
  try {
    const ss = tkGetSpreadsheet_();
    const sheet = tkGetVjRosterSheet_(ss);
    const uploaderList = tkGetUploaderList_();
    const defaultTeams = ['ACE', 'C-ACE', '103 - ACE', 'A - ACE', 'B - ACE', '106-ACE', 'Z-ACE', 'ACE-108', 'T-ACE'];

    if (!sheet) {
      return { teams: defaultTeams, vjList: [], uploaders: uploaderList };
    }
    
    const data = sheet.getDataRange().getValues();
    if (data.length <= 1) return { teams: defaultTeams, vjList: [], uploaders: uploaderList };

    // Both supported roster tabs use column H as the canonical TikTok ID source.
    const tiktokCol = 7; // Col H (zero-based index)
    const vjCol = 1;     // Col B
    const teamCol = 2;   // Col C

    const teamSet = new Set(defaultTeams);
    const vjList = [];
    const vjMap = {};

    for (let i = 1; i < data.length; i++) {
      const vjNameRaw = data[i][vjCol] ? data[i][vjCol].toString().trim() : '';
      const teamNameRaw = data[i][teamCol] ? data[i][teamCol].toString().trim() : '';
      const rawVjTikTok = data[i][tiktokCol] ? data[i][tiktokCol].toString().trim() : '';
      const vjTiktokIdRaw = tkExtractTikTokId_(rawVjTikTok) || rawVjTikTok.replace(/^@/, '');

      if (vjNameRaw && vjNameRaw.toUpperCase() !== 'NAME' && vjNameRaw.toUpperCase() !== 'VJ NAME') {
        const vjName = vjNameRaw;
        const teamName = tkNormalizeTeamLabel_(teamNameRaw) || TK_FALLBACK_TEAM_NAME;

        if (teamName && teamName !== 'ไม่ระบุทีม' && teamName !== '-') {
          teamSet.add(teamName);
        }

        const cleanKey = vjName.toLowerCase();
        if (!vjMap[cleanKey]) {
          vjMap[cleanKey] = {
            vj: vjName,
            team: teamName,
            vjTiktokId: vjTiktokIdRaw || vjName
          };
          vjList.push(vjMap[cleanKey]);
        } else {
          if (teamName && teamName !== 'ไม่ระบุทีม' && teamName !== '-') {
            vjMap[cleanKey].team = teamName;
          }
          // Repeated VJ rows can have an ID in a later row; retain it for profile links.
          if (vjTiktokIdRaw && (!vjMap[cleanKey].vjTiktokId || vjMap[cleanKey].vjTiktokId === vjMap[cleanKey].vj)) {
            vjMap[cleanKey].vjTiktokId = vjTiktokIdRaw;
          }
        }
      }
    }
    
    const sortedTeams = Array.from(teamSet).sort();
    vjList.sort((a, b) => a.vj.localeCompare(b.vj));
    
    const result = { teams: sortedTeams, vjList: vjList, uploaders: uploaderList };
    try { cache.put('vj_team_roster_v3', JSON.stringify(result), 60); } catch (ignore) {}
    return result;
  } catch (e) {
    return { teams: ['ACE', 'C-ACE', '103 - ACE', 'A - ACE', 'B - ACE', '106-ACE', 'Z-ACE', 'ACE-108', 'T-ACE'], vjList: [], uploaders: ['System Admin'] };
  }
}

function tkGetTeamByVjName_(vjName, vjList) {
  if (!vjName || vjName === '-') return TK_FALLBACK_TEAM_NAME;
  const cleanVj = vjName.trim().toLowerCase();

  if (!vjList || !Array.isArray(vjList) || vjList.length === 0) return TK_FALLBACK_TEAM_NAME;

  for (let item of vjList) {
    if (item && item.vj && item.vj.trim().toLowerCase() === cleanVj) {
      return item.team && item.team !== 'ไม่ระบุทีม' && item.team !== '-' ? tkNormalizeTeamLabel_(item.team) : TK_FALLBACK_TEAM_NAME;
    }
  }

  for (let item of vjList) {
    if (!item || !item.vj) continue;
    const sysVj = item.vj.trim().toLowerCase();
    if (cleanVj.includes(sysVj) || sysVj.includes(cleanVj)) {
      return item.team && item.team !== 'ไม่ระบุทีม' && item.team !== '-' ? tkNormalizeTeamLabel_(item.team) : TK_FALLBACK_TEAM_NAME;
    }
  }

  return TK_FALLBACK_TEAM_NAME;
}

function tkGetUserData_(page, pageSize) {
  try {
    // API paging: read a bounded block from the sheet instead of the full dataset.
    page = Math.max(0, Number(page) || 0);
    pageSize = Math.min(1000, Math.max(100, Number(pageSize) || 500));
    const ss = tkGetSpreadsheet_();
    let sheet = ss.getSheetByName(TK_USER_SHEET_NAME);
    const newHeader = ['ID TikTok', 'User Name', 'TikTok URL', 'Assigned VJ', 'Team', 'เหรียญวันนี้', 'เหรียญสะสมทั้งหมด', 'Last Updated', 'Uploaded By', 'Total Days', 'Submission Dates'];

    if (!sheet) {
      sheet = ss.insertSheet(TK_USER_SHEET_NAME);
      sheet.appendRow(newHeader);
      sheet.getRange(1, 1, 1, 11).setFontWeight('bold').setBackground('#e5e7eb');
      return { users: [], dataVersion: '0', cutoffTimeNotice: '08:00 น.' };
    }

    const lastRow = sheet.getLastRow();
    const lastCol = Math.max(sheet.getLastColumn(), 11);
    if (lastRow <= 1) return { users: [], dataVersion: tkGetDataVersion_().version, hasMore: false, warnings: [], cutoffTimeNotice: '08:00 น.' };
    const firstDataRow = 2 + page * pageSize;
    if (firstDataRow > lastRow) return { users: [], dataVersion: tkGetDataVersion_().version, hasMore: false, warnings: [], cutoffTimeNotice: '08:00 น.' };
    const rowsToRead = Math.min(pageSize, lastRow - firstDataRow + 1);
    const data = sheet.getRange(firstDataRow, 1, rowsToRead, lastCol).getValues();

    const vjData = tkGetVjAndTeamData_();
    const vjTiktokMap = {};
    if (vjData && vjData.vjList) {
      vjData.vjList.forEach(item => {
        if (item.vj) {
          vjTiktokMap[item.vj.toLowerCase()] = item.vjTiktokId || item.vj;
        }
      });
    }

    // คำนวณวันทำการ ณ ปัจจุบันโดยตัดรอบที่เวลา 08:00 น.
    const todayDateStr = tkGetDateStr_(new Date());
    const users = [];
    const warnings = [];
    const vjCorrections = [];
    const hasCoinCols = data[0].length >= 11;

    for (let i = 0; i < data.length; i++) {
      const row = data[i];
      if (row[0] || row[2]) {
        let rawId = row[0] ? row[0].toString().trim() : '';
        let rawUrl = row[2] ? row[2].toString().trim() : '';

        const tiktokId = tkExtractTikTokId_(rawUrl) || tkExtractTikTokId_(rawId) || rawId.replace(/^@/, '');
        if (!tiktokId) continue;

        const userName = (row[1] && row[1].toString().trim()) ? row[1].toString().trim() : tiktokId;
        const tiktokUrl = 'https://www.tiktok.com/@' + tiktokId;
        
        const rawVj = row[3] ? row[3].toString().trim() : '-';
        const vjNameVal = tkNormalizeVjName_(rawVj, vjData.vjList);
        if (rawVj && rawVj !== '-' && vjNameVal !== rawVj) {
          warnings.push({ row: firstDataRow + i, from: rawVj, to: vjNameVal });
          vjCorrections.push({ row: firstDataRow + i, value: vjNameVal });
        } else if (rawVj && rawVj !== '-' && tkGetTeamByVjName_(vjNameVal, vjData.vjList) === 'ไม่ระบุทีม') {
          warnings.push({ row: firstDataRow + i, from: rawVj, to: '', unknown: true });
        }
        const vjTiktokIdVal = vjTiktokMap[vjNameVal.toLowerCase()] || vjNameVal;

        let teamName = tkGetTeamByVjName_(vjNameVal, vjData.vjList);
        if (teamName === 'ไม่ระบุทีม' && row[4]) {
          teamName = row[4].toString().trim();
        }

        let todayCoins = 0;
        let monthlyCoins = 0;
        let dtInfo, updatedAtStr, updatedAtTime, uploadedBy, rawDatesStr, totalDaysIdx, datesIdx;

        if (hasCoinCols) {
          todayCoins = parseFloat(row[5]) || 0;
          monthlyCoins = parseFloat(row[6]) || 0;
          dtInfo = tkParseDateTimeAD_(row[7]);
          uploadedBy = row[8] ? row[8].toString().trim() : '-';
          totalDaysIdx = 9;
          datesIdx = 10;
        } else {
          dtInfo = tkParseDateTimeAD_(row[5]);
          uploadedBy = row[6] ? row[6].toString().trim() : '-';
          totalDaysIdx = 7;
          datesIdx = 8;
        }

        updatedAtStr = dtInfo.dateStr;
        updatedAtTime = dtInfo.timestamp;

        rawDatesStr = row[datesIdx] ? row[datesIdx].toString().trim() : '';
        let datesArr = [];
        if (rawDatesStr) {
          datesArr = rawDatesStr.split(',')
            .map(s => tkSanitizeDateStr_(s))
            .filter(s => s.length > 0);
        }

        if (datesArr.length === 0 && updatedAtStr) {
          const dStr = tkSanitizeDateStr_(updatedAtStr);
          if (dStr) datesArr.push(dStr);
        }

        const uniqueDates = Array.from(new Set(datesArr));
        let totalDays = parseInt(row[totalDaysIdx]) || uniqueDates.length || 1;
        if (uniqueDates.length > 0) totalDays = uniqueDates.length;

        const isToday = uniqueDates.includes(todayDateStr) || (tkSanitizeDateStr_(updatedAtStr) === todayDateStr);

        users.push({
          rowNum: firstDataRow + i,
          tiktokId: tiktokId,
          userName: userName,
          tiktokUrl: tiktokUrl,
          vjName: vjNameVal,
          vjTiktokId: vjTiktokIdVal,
          teamName: teamName,
          todayCoins: todayCoins,
          monthlyCoins: monthlyCoins,
          updatedAt: updatedAtStr,
          updatedAtTime: updatedAtTime,
          uploadedBy: uploadedBy,
          isUpdatedToday: isToday,
          totalDays: totalDays,
          submissionDates: uniqueDates
        });
      }
    }

    users.sort((a, b) => b.updatedAtTime - a.updatedAtTime);
    // Correct near-match VJ labels in bounded batches; unknown names are surfaced for admin review.
    if (vjCorrections.length) {
      const lock = LockService.getScriptLock();
      if (lock.tryLock(5000)) {
        try {
          vjCorrections.sort((a, b) => a.row - b.row);
          let i = 0;
          while (i < vjCorrections.length) {
            let j = i + 1;
            while (j < vjCorrections.length && vjCorrections[j].row === vjCorrections[j - 1].row + 1) j++;
            sheet.getRange(vjCorrections[i].row, 4, j - i, 1).setValues(vjCorrections.slice(i, j).map(c => [c.value]));
            i = j;
          }
          tkInvalidateDataVersion_();
        } finally { lock.releaseLock(); }
      }
    }
    const versionObj = tkGetDataVersion_();
    return { users: users, dataVersion: versionObj.version, hasMore: firstDataRow + rowsToRead - 1 < lastRow,
      warnings: warnings, cutoffTimeNotice: '08:00 น.' };
  } catch (e) {
    throw new Error('ไม่สามารถดึงข้อมูล User ได้: ' + e.message);
  }
}


/** One-time, resumable backfill: canonicalize historical VJ labels and their team values in small chunks. */
function tkNormalizeHistoricalVjTeamData_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { done: false, busy: true, processed: 0 };
  try {
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty('historical_vj_team_backfill_v6') === 'DONE') return { done: true, processed: 0 };
    const ss = tkGetSpreadsheet_();
    const sheet = ss.getSheetByName(TK_USER_SHEET_NAME);
    if (!sheet || sheet.getLastRow() <= 1) {
      props.setProperty('historical_vj_team_backfill_v6', 'DONE');
      return { done: true, processed: 0 };
    }
    const startRow = Math.max(2, Number(props.getProperty('historical_vj_team_cursor_v6')) || 2);
    const endRow = Math.min(sheet.getLastRow(), startRow + 999);
    const roster = tkGetVjAndTeamData_().vjList || [];
    if (!roster.length) throw new Error('ไม่พบรายชื่อ VJ ในชีต vj mc all หรือ vj mv all จึงยังปรับข้อมูลย้อนหลังไม่ได้');
    const values = sheet.getRange(startRow, 4, endRow - startRow + 1, 2).getValues();
    let changed = 0;
    values.forEach(function(row) {
      const rawVj = String(row[0] || '').trim();
      // Keep an explicit placeholder for missing VJ names; missing/unmatched ownership goes to ACE.
      const canonicalVj = (!rawVj || rawVj === '-') ? '-' : tkNormalizeVjName_(rawVj, roster);
      const rosterTeam = canonicalVj === '-' ? 'ไม่ระบุทีม' : tkGetTeamByVjName_(canonicalVj, roster);
      const canonicalTeam = (rosterTeam && rosterTeam !== 'ไม่ระบุทีม' && rosterTeam !== '-')
        ? tkNormalizeTeamLabel_(rosterTeam) : TK_FALLBACK_TEAM_NAME;
      if (row[0] !== canonicalVj) { row[0] = canonicalVj; changed++; }
      if (row[1] !== canonicalTeam) { row[1] = canonicalTeam; changed++; }
    });
    // Write the bounded D:E block in one operation; unknown VJs keep their existing team for review.
    if (changed > 0) sheet.getRange(startRow, 4, values.length, 2).setValues(values);
    const nextRow = endRow + 1;
    const done = nextRow > sheet.getLastRow();
    if (done) {
      props.setProperty('historical_vj_team_backfill_v6', 'DONE');
      props.deleteProperty('historical_vj_team_cursor_v6');
    } else props.setProperty('historical_vj_team_cursor_v6', String(nextRow));
    tkInvalidateDataVersion_();
    return { done: done, nextRow: done ? null : nextRow, processed: values.length, changed: changed };
  } finally { lock.releaseLock(); }
}


/** Run from the Apps Script editor to process the next 1,000 historical rows. Re-run until done=true. */
function tkUpdateExistingVjTeamData_() {
  return tkNormalizeHistoricalVjTeamData_();
}

function tkProcessParsedExcelData_(items, customDateStr, customUploader, userInfo, clientInfo, giftRecords) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { success: false, message: 'ระบบกำลังบันทึกข้อมูล โปรดลองอีกครั้ง' };
  try {
    if (!items || !Array.isArray(items) || items.length === 0) {
      return { success: false, message: 'ไม่พบข้อมูลในไฟล์ Excel ที่อัปโหลด' };
    }

    const ss = tkGetSpreadsheet_();
    let sheet = ss.getSheetByName(TK_USER_SHEET_NAME);
    const newHeader = ['ID TikTok', 'User Name', 'TikTok URL', 'Assigned VJ', 'Team', 'เหรียญวันนี้', 'เหรียญสะสมทั้งหมด', 'Last Updated', 'Uploaded By', 'Total Days', 'Submission Dates'];
    
    if (!sheet) {
      sheet = ss.insertSheet(TK_USER_SHEET_NAME);
      sheet.appendRow(newHeader);
      sheet.getRange(1, 1, 1, 11).setFontWeight('bold').setBackground('#e5e7eb');
    } else {
      if (sheet.getLastColumn() < 11) {
        sheet.getRange(1, 1, 1, 11).setValues([newHeader]).setFontWeight('bold').setBackground('#e5e7eb');
      }
    }

    const vjData = tkGetVjAndTeamData_();

    if (sheet.getLastColumn() >= 7 && sheet.getRange(1, 7).getDisplayValue() !== 'เหรียญสะสมทั้งหมด') {
      sheet.getRange(1, 7).setValue('เหรียญสะสมทั้งหมด');
    }
    const existingData = sheet.getDataRange().getValues();
    const existingMap = new Map();

    for (let i = 1; i < existingData.length; i++) {
      const existingId = existingData[i][0] ? existingData[i][0].toString().trim().toLowerCase().replace(/^@/, '') : '';
      const existingVjRaw = existingData[i][3] ? existingData[i][3].toString().trim() : '-';
      const existingVj = tkNormalizeVjName_(existingVjRaw, vjData.vjList).toLowerCase();

      if (existingId) {
        existingMap.set(existingId + '|' + existingVj, {
          rowNum: i + 1,
          userName: existingData[i][1] ? existingData[i][1].toString().trim() : '',
          todayCoins: parseFloat(String(existingData[i][5] || 0).replace(/,/g, '')) || 0,
          monthlyCoins: parseFloat(String(existingData[i][6] || 0).replace(/,/g, '')) || 0,
          lastUpdateStr: existingData[i][7] ? existingData[i][7].toString().trim() : '',
          totalDays: parseInt(existingData[i][9]) || 0,
          submissionDatesStr: existingData[i][10] ? existingData[i][10].toString().trim() : ''
        });
      }
    }

    const uploadTimestamp = tkParseInputDate_(customDateStr);
    const targetDateStr = tkGetDateStr_(uploadTimestamp);
    const uploadDateTimeFormatted = tkGetDateTimeStr_(uploadTimestamp);
    
    let uploadedBy = customUploader ? customUploader.trim() : '';
    if (!uploadedBy && userInfo) uploadedBy = userInfo.displayName || userInfo.username;
    if (!uploadedBy) uploadedBy = 'System Admin';

    let addedCount = 0;
    let updatedCount = 0;
    const rowsToAppend = [];
    const updatedRows = new Map();

    // Collapse duplicate records in the upload by TikTok ID + canonical VJ and sum their coins.
    const batchMap = new Map();
    let validInputCount = 0;
    items.forEach(item => {
      const tiktokId = tkExtractTikTokId_(item.tiktokUrl) || tkExtractTikTokId_(item.tiktokId);
      if (!tiktokId) return;
      validInputCount++;
      const userName = item.userName || tiktokId;
      const vjName = tkNormalizeVjName_(item.vjName, vjData.vjList);
      let teamName = tkGetTeamByVjName_(vjName, vjData.vjList);
      if ((!teamName || teamName === 'ACE') && item.teamName && item.teamName !== '-' && item.teamName !== 'ไม่ระบุทีม') {
        teamName = tkNormalizeTeamLabel_(item.teamName) || TK_FALLBACK_TEAM_NAME;
      }
      const coinsInput = parseFloat(String(item.coins == null ? 0 : item.coins).replace(/,/g, '')) || 0;
      const key = tiktokId.toLowerCase() + '|' + vjName.toLowerCase();
      const current = batchMap.get(key);
      if (current) {
        current.coins += coinsInput;
        if ((!current.userName || current.userName === current.tiktokId) && userName) current.userName = userName;
        current.teamName = teamName || current.teamName;
      } else {
        batchMap.set(key, { tiktokId: tiktokId, userName: userName, vjName: vjName, teamName: teamName,
          coins: coinsInput, tiktokUrl: 'https://www.tiktok.com/@' + tiktokId });
      }
    });
    const duplicateCount = validInputCount - batchMap.size;

    Array.from(batchMap.values()).forEach(item => {
      const tiktokId = item.tiktokId;
      const userName = item.userName;
      const vjName = item.vjName;
      const teamName = item.teamName;
      const coinsInput = item.coins;
      const tiktokUrl = item.tiktokUrl;
      const compositeKey = tiktokId.toLowerCase() + '|' + vjName.toLowerCase();

      if (existingMap.has(compositeKey)) {
        const existingItem = existingMap.get(compositeKey);
        const rowNum = existingItem.rowNum;

        let datesArr = existingItem.submissionDatesStr
          ? existingItem.submissionDatesStr.split(',').map(s => tkSanitizeDateStr_(s)).filter(s => s.length > 0)
          : [];

        if (datesArr.length === 0 && existingItem.lastUpdateStr) {
          const dStr = tkSanitizeDateStr_(existingItem.lastUpdateStr);
          if (dStr) datesArr.push(dStr);
        }

        if (!datesArr.includes(targetDateStr)) {
          datesArr.unshift(targetDateStr);
        }

        const uniqueDates = Array.from(new Set(datesArr));
        const totalDays = uniqueDates.length;
        const datesStr = uniqueDates.join(',');
        const finalUserName = (userName && userName !== tiktokId) ? userName : (existingItem.userName || tiktokId);

        // Today's value is the sum of all matching rows in this upload. Re-uploading the same day replaces that day,
        // while keeping other days in the month intact, so retries do not double count.
        const todayCoins = coinsInput;
        const previousOpDate = tkSanitizeDateStr_(existingItem.lastUpdateStr);
        // Column G now stores a cumulative all-time total. Replace the prior same-day amount on retries;
        // otherwise add the newly uploaded daily total regardless of month.
        const totalCoins = previousOpDate === targetDateStr
          ? Math.max(0, existingItem.monthlyCoins - existingItem.todayCoins) + todayCoins
          : existingItem.monthlyCoins + todayCoins;

        updatedRows.set(rowNum, [
          tiktokId, finalUserName, tiktokUrl, vjName, teamName,
          todayCoins, totalCoins, uploadDateTimeFormatted, uploadedBy, totalDays, datesStr
        ]);

        updatedCount++;
      } else {
        const uniqueDates = [targetDateStr];
        const totalDays = 1;
        const datesStr = targetDateStr;
        const todayCoins = coinsInput;
        const totalCoins = coinsInput;

        rowsToAppend.push([
          tiktokId, userName, tiktokUrl, vjName, teamName,
          todayCoins, totalCoins, uploadDateTimeFormatted, uploadedBy, totalDays, datesStr
        ]);

        addedCount++;
      }
    });

    // Batch write: contiguous spans are written with one setValues call each.
    const rowNums = Array.from(updatedRows.keys()).sort((a, b) => a - b);
    let spanStart = 0;
    while (spanStart < rowNums.length) {
      let spanEnd = spanStart + 1;
      while (spanEnd < rowNums.length && rowNums[spanEnd] === rowNums[spanEnd - 1] + 1) spanEnd++;
      const first = rowNums[spanStart];
      const values = rowNums.slice(spanStart, spanEnd).map(r => updatedRows.get(r));
      sheet.getRange(first, 1, values.length, 11).setValues(values);
      spanStart = spanEnd;
    }
    if (rowsToAppend.length > 0) {
      sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAppend.length, 11).setValues(rowsToAppend);
    }

    const savedGiftCount = tkSaveGiftDetails_(ss, giftRecords, uploadedBy);

    tkInvalidateDataVersion_();
    const userRole = userInfo ? userInfo.role : 'ADMIN';
    const stageName = userInfo ? userInfo.displayName : 'Admin';
    const ip = clientInfo ? clientInfo.ip : 'Unknown IP';
    const device = clientInfo ? clientInfo.device : 'Unknown Device';
    
    tkRecordLog_(
      userRole, stageName, 'EXCEL_UPLOAD', 
      'อัปโหลดข้อมูล (รอบวันทำการ 08:00 น. | เพิ่มใหม่: ' + addedCount + ' รายการ, อัปเดต: ' + updatedCount + ' รายการ, รวมแถวซ้ำ: ' + duplicateCount + ' รายการ)', 
      ip, device, 'SUCCESS'
    );

    return {
      success: true,
      message: 'นำเข้าข้อมูลเรียบร้อยแล้ว!\n(รอบวันทำการ 08:00 น.)\nเพิ่มใหม่ ' + addedCount + ' รายการ, อัปเดต ' + updatedCount + ' รายการ, รวมแถวซ้ำ ' + duplicateCount + ' รายการ\nบันทึกรายละเอียดของขวัญใหม่ ' + savedGiftCount + ' รายการ\nยอดเหรียญวันนี้ที่รวมจากไฟล์: ' + Array.from(batchMap.values()).reduce((sum, x) => sum + x.coins, 0).toLocaleString()
    };

  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาดในการประมวลผลไฟล์ Excel: ' + e.message };
  } finally { lock.releaseLock(); }
}

/** Persist event-level Gift Record rows separately. Re-imports overwrite matching source records instead of duplicating them. */
function tkSaveGiftDetails_(ss, giftRecords, uploadedBy) {
  if (!Array.isArray(giftRecords) || !giftRecords.length) return 0;
  const headers = ['Record Key', 'Event Time', 'Round', 'VJ', 'Gifter Name', 'TikTok ID', 'Bound', 'Gift Name', 'Quantity', 'Unit Price', 'Total Coins', 'Collection ID', 'Uploaded By', 'Source File'];
  let sheet = ss.getSheetByName(TK_GIFT_DETAIL_SHEET_NAME);
  if (!sheet) { sheet = ss.insertSheet(TK_GIFT_DETAIL_SHEET_NAME); sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#ede9fe'); }
  else if (sheet.getLastRow() === 0) sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  else if (sheet.getLastColumn() < headers.length) sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  const lastRow = sheet.getLastRow();
  const existing = new Map();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues().forEach((row, index) => {
      const key = String(row[0] || '');
      if (key) existing.set(key, index + 2);
    });
  }
  const pending = new Map();
  const updates = new Map();
  giftRecords.forEach(g => {
    if (!g || !g.sourceKey || !g.giftName || !g.vjName) return;
    const key = String(g.sourceKey);
    const values = [key, String(g.eventTime || ''), String(g.round || ''), String(g.vjName || ''), String(g.giverName || ''), String(g.tiktokId || ''), String(g.bound || ''), String(g.giftName || ''), Number(g.quantity) || 0, Number(g.unitPrice) || 0, Number(g.totalCoins) || 0, String(g.collectionId || ''), String(uploadedBy || ''), String(g.sourceFile || '')];
    const existingRow = existing.get(key);
    if (existingRow) updates.set(existingRow, values);
    else pending.set(key, values); // Last copy of a source key in this upload overwrites earlier copies.
  });
  const rowNumbers = Array.from(updates.keys()).sort((a, b) => a - b);
  let spanStart = 0;
  while (spanStart < rowNumbers.length) {
    let spanEnd = spanStart + 1;
    while (spanEnd < rowNumbers.length && rowNumbers[spanEnd] === rowNumbers[spanEnd - 1] + 1) spanEnd++;
    const firstRow = rowNumbers[spanStart];
    const values = rowNumbers.slice(spanStart, spanEnd).map(row => updates.get(row));
    sheet.getRange(firstRow, 1, values.length, headers.length).setValues(values);
    spanStart = spanEnd;
  }
  const newRows = Array.from(pending.values());
  if (newRows.length) sheet.getRange(sheet.getLastRow() + 1, 1, newRows.length, headers.length).setValues(newRows);
  if (newRows.length || updates.size) {
    // Summary aggregates must refresh even when an import overwrites existing rows without changing row count.
    PropertiesService.getScriptProperties().setProperty('gift_analytics_version', String(Date.now()));
  }
  return newRows.length + updates.size;
}

/** Paginated server endpoint; large gift ledgers never get included in the initial user data load. */
function tkGetGiftDetailsForVj_(vjName, searchText, page, pageSize) {
  const name = String(vjName || '').trim().toLowerCase();
  if (!name) return { rows: [], total: 0, page: 1, pageSize: 50 };
  page = Math.max(1, Number(page) || 1);
  pageSize = Math.min(100, Math.max(20, Number(pageSize) || 50));
  const query = String(searchText || '').trim().toLowerCase();
  const ss = tkGetSpreadsheet_();
  const sheet = ss.getSheetByName(TK_GIFT_DETAIL_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return { rows: [], total: 0, page: page, pageSize: pageSize };
  const cache = CacheService.getScriptCache();
  const cacheKey = 'gift_vj_' + sheet.getLastRow() + '_' + Utilities.base64EncodeWebSafe(name).slice(0, 35);
  let rows;
  const cached = cache.get(cacheKey);
  if (cached) { try { rows = JSON.parse(cached); } catch (e) {} }
  if (!rows) {
    const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 14).getDisplayValues();
    rows = data.filter(r => String(r[3] || '').trim().toLowerCase() === name).map(r => ({
      eventTime: r[1], round: r[2], vjName: r[3], giverName: r[4], tiktokId: r[5], bound: r[6],
      giftName: r[7], quantity: Number(r[8]) || 0, unitPrice: Number(r[9]) || 0, totalCoins: Number(r[10]) || 0,
      collectionId: r[11], sourceFile: r[13]
    }));
    rows.sort((a, b) => String(b.eventTime).localeCompare(String(a.eventTime)));
    const vjRoster = (tkGetVjAndTeamData_().vjList || []).find(v => String(v.vj || '').trim().toLowerCase() === name);
    rows.forEach(r => { r.vjTiktokId = vjRoster ? String(vjRoster.vjTiktokId || vjRoster.vj || '').replace(/^@/, '') : ''; });
    try { cache.put(cacheKey, JSON.stringify(rows), 300); } catch (e) {}
  }
  const filtered = query ? rows.filter(r => [r.giverName, r.tiktokId, r.giftName].some(v => String(v || '').toLowerCase().includes(query))) : rows;
  const start = (page - 1) * pageSize;
  return { rows: filtered.slice(start, start + pageSize), total: filtered.length, page: page, pageSize: pageSize };
}

/** Return compact Gift_Details aggregates for the report; never sends the full ledger to the browser. */
function tkGetGiftAnalyticsSummary_(startDate, endDate, teamFilter) {
  const ss = tkGetSpreadsheet_();
  const sheet = ss.getSheetByName(TK_GIFT_DETAIL_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return { teams: [], gifts: [], totalRows: 0 };
  const start = String(startDate || '').trim();
  const end = String(endDate || '').trim();
  const selectedTeam = tkNormalizeTeamLabel_(teamFilter || '');
  const dataVersion = PropertiesService.getScriptProperties().getProperty('gift_analytics_version') || '0';
  const cacheKey = 'gift_analytics_v2_' + dataVersion + '_' + sheet.getLastRow() + '_' + start + '_' + end + '_' + selectedTeam;
  const cache = CacheService.getScriptCache();
  const cached = cache.get(cacheKey);
  if (cached) { try { return JSON.parse(cached); } catch (ignore) {} }

  const roster = tkGetVjAndTeamData_().vjList || [];
  const teamByVj = new Map();
  roster.forEach(v => teamByVj.set(String(v.vj || '').trim().toLowerCase(), tkNormalizeTeamLabel_(v.team) || TK_FALLBACK_TEAM_NAME));
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 14).getDisplayValues();
  const teamGroups = new Map();
  const giftGroups = new Map();
  let totalRows = 0;
  // Return every roster team in the selector, including teams with zero gifts in the chosen date range.
  Array.from(new Set(Array.from(teamByVj.values()).concat([TK_FALLBACK_TEAM_NAME]))).forEach(team => {
    teamGroups.set(team, { team: team, records: 0, quantity: 0, coins: 0, senders: new Set() });
  });

  rows.forEach(r => {
    const day = tkGiftEventDate_(r[1]);
    if ((start || end) && !day) return;
    if (start && day < start) return;
    if (end && day > end) return;
    const vj = String(r[3] || '').trim();
    const gift = String(r[7] || '').trim();
    if (!gift) return;
    const team = teamByVj.get(vj.toLowerCase()) || TK_FALLBACK_TEAM_NAME;
    const senderId = String(r[5] || '').replace(/^@/, '').trim().toLowerCase();
    const senderName = String(r[4] || '').trim().toLowerCase();
    const senderKey = senderId || senderName;
    const quantity = Number(r[8]) || 0;
    const coins = Number(r[10]) || 0;
    const teamEntry = teamGroups.get(team) || { team: team, records: 0, quantity: 0, coins: 0, senders: new Set() };
    teamEntry.records++; teamEntry.quantity += quantity; teamEntry.coins += coins;
    if (senderKey) teamEntry.senders.add(senderKey);
    teamGroups.set(team, teamEntry);
    if (!selectedTeam || team.toLowerCase() === selectedTeam.toLowerCase()) {
      const giftKey = gift.toLowerCase();
      const giftEntry = giftGroups.get(giftKey) || { name: gift, records: 0, quantity: 0, coins: 0, senders: new Set() };
      giftEntry.records++; giftEntry.quantity += quantity; giftEntry.coins += coins;
      if (senderKey) giftEntry.senders.add(senderKey);
      giftGroups.set(giftKey, giftEntry);
    }
    totalRows++;
  });

  const result = {
    teams: Array.from(teamGroups.values()).map(x => ({ team: x.team, records: x.records, senders: x.senders.size, quantity: x.quantity, coins: x.coins })).sort((a, b) => b.coins - a.coins),
    gifts: Array.from(giftGroups.values()).map(x => ({ name: x.name, records: x.records, senders: x.senders.size, quantity: x.quantity, coins: x.coins })).sort((a, b) => b.senders - a.senders || b.quantity - a.quantity || b.coins - a.coins),
    totalRows: totalRows
  };
  try { cache.put(cacheKey, JSON.stringify(result), 60); } catch (ignore) {}
  return result;
}

/** Convert stored XLSX date serials and common date strings to ISO day for reliable range filtering. */
function tkGiftEventDate_(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  let m = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  m = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (m) return m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2); // XLSX/TikTok report dates are month/day/year.
  if (/^\d+(\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial > 20000 && serial < 100000) {
      const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
      return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
    }
  }
  return '';
}

/** Paginated event-level detail for one selected gift in the report modal. */
function tkGetGiftSendDetails_(giftName, startDate, endDate, teamFilter, page, pageSize) {
  const selectedGift = String(giftName || '').trim();
  if (!selectedGift) return { rows: [], total: 0, page: 1, pageSize: 50 };
  page = Math.max(1, Number(page) || 1);
  pageSize = Math.min(100, Math.max(20, Number(pageSize) || 50));
  const start = String(startDate || '').trim();
  const end = String(endDate || '').trim();
  const selectedTeam = tkNormalizeTeamLabel_(teamFilter || '');
  const ss = tkGetSpreadsheet_();
  const sheet = ss.getSheetByName(TK_GIFT_DETAIL_SHEET_NAME);
  if (!sheet || sheet.getLastRow() < 2) return { rows: [], total: 0, page: page, pageSize: pageSize };
  const version = PropertiesService.getScriptProperties().getProperty('gift_analytics_version') || '0';
  const digest = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, selectedGift.toLowerCase())).slice(0, 32);
  const cacheKey = 'gift_send_detail_v1_' + version + '_' + sheet.getLastRow() + '_' + digest + '_' + start + '_' + end + '_' + selectedTeam + '_' + page + '_' + pageSize;
  const cache = CacheService.getScriptCache();
  const cached = cache.get(cacheKey);
  if (cached) { try { return JSON.parse(cached); } catch (ignore) {} }

  const teamByVj = new Map();
  (tkGetVjAndTeamData_().vjList || []).forEach(v => teamByVj.set(String(v.vj || '').trim().toLowerCase(), tkNormalizeTeamLabel_(v.team) || TK_FALLBACK_TEAM_NAME));
  const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 14).getDisplayValues();
  const matching = [];
  data.forEach(r => {
    if (String(r[7] || '').trim().toLowerCase() !== selectedGift.toLowerCase()) return;
    const day = tkGiftEventDate_(r[1]);
    if ((start || end) && !day) return;
    if (start && day < start) return;
    if (end && day > end) return;
    const vjName = String(r[3] || '').trim();
    const team = teamByVj.get(vjName.toLowerCase()) || TK_FALLBACK_TEAM_NAME;
    if (selectedTeam && team.toLowerCase() !== selectedTeam.toLowerCase()) return;
    matching.push({ eventTime: r[1], round: r[2], vjName: vjName, team: team, giverName: r[4], tiktokId: r[5], bound: r[6], giftName: r[7], quantity: Number(r[8]) || 0, unitPrice: Number(r[9]) || 0, totalCoins: Number(r[10]) || 0, collectionId: r[11], sourceFile: r[13] });
  });
  matching.sort((a, b) => String(b.eventTime).localeCompare(String(a.eventTime)));
  const first = (page - 1) * pageSize;
  const result = { rows: matching.slice(first, first + pageSize), total: matching.length, page: page, pageSize: pageSize };
  try { cache.put(cacheKey, JSON.stringify(result), 60); } catch (ignore) {}
  return result;
}

function tkProcessBulkUpload_(rawText, defaultTeam, defaultVj, customDateStr, customUploader, userInfo, clientInfo) {
  try {
    if (!rawText || !rawText.trim()) {
      return { success: false, message: 'กรุณาวางข้อมูลข้อความหรือลิงก์ก่อนอัปโหลด' };
    }

    const vjData = tkGetVjAndTeamData_();
    const items = [];
    const lines = rawText.split(/\r?\n/);

    lines.forEach(line => {
      const trimmedLine = line.trim();
      if (!trimmedLine) return;

      const extractedId = tkExtractTikTokId_(trimmedLine);
      if (extractedId) {
        const vjName = tkNormalizeVjName_(defaultVj, vjData.vjList);
        const teamName = tkGetTeamByVjName_(vjName, vjData.vjList) || defaultTeam || '-';
        items.push({
          tiktokId: extractedId,
          userName: extractedId,
          vjName: vjName,
          teamName: teamName,
          coins: 0
        });
      }
    });

    return tkProcessParsedExcelData_(items, customDateStr, customUploader, userInfo, clientInfo);
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + e.message };
  }
}

function tkDeleteUser_(tiktokId, vjName, userInfo, clientInfo) {
  try {
    const ss = tkGetSpreadsheet_();
    const sheet = ss.getSheetByName(TK_USER_SHEET_NAME);
    if (!sheet) return { success: false, message: 'ไม่พบ Sheet ข้อมูล' };
    
    const data = sheet.getDataRange().getValues();
    const targetId = tiktokId.toString().trim().toLowerCase().replace(/^@/, '');
    const targetVj = vjName ? vjName.toString().trim().toLowerCase() : '';
    
    for (let i = 1; i < data.length; i++) {
      const currentId = data[i][0] ? data[i][0].toString().trim().toLowerCase().replace(/^@/, '') : '';
      const currentVj = data[i][3] ? data[i][3].toString().trim().toLowerCase() : '';
      
      if (currentId === targetId && (targetVj === '' || currentVj === targetVj)) {
        sheet.deleteRow(i + 1);
        
        const userRole = userInfo ? userInfo.role : 'ADMIN';
        const stageName = userInfo ? userInfo.displayName : 'Admin';
        const ip = clientInfo ? clientInfo.ip : 'Unknown IP';
        const device = clientInfo ? clientInfo.device : 'Unknown Device';
        
        tkRecordLog_(userRole, stageName, 'DELETE_USER', 'ลบ User TikTok ID: @' + targetId + ' (VJ: ' + (vjName || '-') + ')', ip, device, 'SUCCESS');
        return { success: true, message: 'ลบข้อมูลเรียบร้อยแล้ว / 已成功删除数据' };
      }
    }
    return { success: false, message: 'ไม่พบรายการที่ต้องการลบ' };
  } catch (error) {
    return { success: false, message: 'เกิดข้อผิดพลาด: ' + error.message };
  }
}

/** Batch move selected TikTok user/VJ records to a canonical VJ and its roster team. */
function tkBulkMoveUsers_(userKeys, targetVjName, userInfo, clientInfo) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { success: false, message: 'ระบบกำลังประมวลผลรายการอื่น กรุณาลองใหม่' };
  try {
    const keys = Array.isArray(userKeys) ? userKeys.map(String).filter(Boolean) : [];
    if (!keys.length) return { success: false, message: 'กรุณาเลือกรายการอย่างน้อย 1 รายการ' };
    const roster = tkGetVjAndTeamData_();
    const target = (roster.vjList || []).find(v => String(v.vj || '').trim().toLowerCase() === String(targetVjName || '').trim().toLowerCase());
    if (!target) return { success: false, message: 'ไม่พบชื่อ VJ ที่เลือกใน roster กรุณาเลือกชื่อจากรายการ' };
    const ss = tkGetSpreadsheet_();
    const sheet = ss.getSheetByName(TK_USER_SHEET_NAME);
    if (!sheet || sheet.getLastRow() < 2) return { success: false, message: 'ไม่พบข้อมูล User' };
    const data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 11).getValues();
    const keySet = new Set(keys.map(k => k.toLowerCase()));
    const newVj = String(target.vj).trim();
    const newTeam = tkNormalizeTeamLabel_(target.team) || TK_FALLBACK_TEAM_NAME;
    let moved = 0;
    const foundKeys = new Set();
    const changedRows = [];
    data.forEach((row, i) => {
      const id = String(row[0] || '').trim().replace(/^@/, '').toLowerCase();
      const oldVj = String(row[3] || '').trim().toLowerCase();
      const key = id + '|' + oldVj;
      if (!id || !keySet.has(key)) return;
      changedRows.push({ row: i + 2, vj: newVj, team: newTeam });
      foundKeys.add(key);
      moved++;
    });
    // Update only assignment columns in contiguous spans, preserving coin/history fields.
    changedRows.sort((a, b) => a.row - b.row);
    let spanStart = 0;
    while (spanStart < changedRows.length) {
      let spanEnd = spanStart + 1;
      while (spanEnd < changedRows.length && changedRows[spanEnd].row === changedRows[spanEnd - 1].row + 1) spanEnd++;
      const span = changedRows.slice(spanStart, spanEnd);
      sheet.getRange(span[0].row, 4, span.length, 2).setValues(span.map(x => [x.vj, x.team]));
      spanStart = spanEnd;
    }
    if (moved) {
      tkInvalidateDataVersion_();
      tkRecordLog_(userInfo && userInfo.role || 'ADMIN', userInfo && (userInfo.displayName || userInfo.username) || 'Admin',
        'BULK_MOVE_USERS', 'ย้าย ' + moved + ' รายการไปยัง VJ ' + newVj + ' / ทีม ' + newTeam,
        clientInfo && clientInfo.ip || 'Unknown IP', clientInfo && clientInfo.device || 'Unknown Device', 'SUCCESS');
    }
    const notFound = keySet.size - foundKeys.size;
    return { success: true, moved: moved, notFound: notFound, vjName: newVj, teamName: newTeam,
      message: 'ย้าย ' + moved + ' รายการไปยัง ' + newVj + ' (' + newTeam + ') เรียบร้อยแล้ว' + (notFound ? ' · ไม่พบ ' + notFound + ' รายการ' : '') };
  } catch (e) {
    return { success: false, message: 'เกิดข้อผิดพลาดในการย้ายรายการ: ' + e.message };
  } finally {
    lock.releaseLock();
  }
}

/** Public names the module page may call, mapped to the private implementations above. */
function tkPublicApi_() {
  return {
    getDataVersion: 'tkGetDataVersion_',
    saveGameRoundRecords: 'tkSaveGameRoundRecords_',
    getGameReportGroups: 'tkGetGameReportGroups_',
    getGameGroupSessionDetails: 'tkGetGameGroupSessionDetails_',
    getGameRoundReport: 'tkGetGameRoundReport_',
    getGameSessionReport: 'tkGetGameSessionReport_',
    getMcaDashboardReport: 'tkGetMcaDashboardReport_',
    getMcaCreatorSessionReport: 'tkGetMcaCreatorSessionReport_',
    getLogData: 'tkGetLogData_',
    logClientEvent: 'tkLogClientEvent_',
    getUploaderList: 'tkGetUploaderList_',
    getVjAndTeamData: 'tkGetVjAndTeamData_',
    getUserData: 'tkGetUserData_',
    processParsedExcelData: 'tkProcessParsedExcelData_',
    getGiftDetailsForVj: 'tkGetGiftDetailsForVj_',
    getGiftAnalyticsSummary: 'tkGetGiftAnalyticsSummary_',
    getGiftSendDetails: 'tkGetGiftSendDetails_',
    processBulkUpload: 'tkProcessBulkUpload_',
    deleteUser: 'tkDeleteUser_',
    bulkMoveUsers: 'tkBulkMoveUsers_'
  };
}

// Arguments that carry the acting user. They are replaced with the verified
// session user so the browser cannot log or upload under another name.
var TK_USER_ARG_INDEX_ = { saveGameRoundRecords: 1, processParsedExcelData: 3, processBulkUpload: 5, deleteUser: 2, bulkMoveUsers: 2 };

/** Single browser entry point for the tiktok module: tiktokCall(sessionToken, method, args). */
function tiktokCall(sessionToken, method, args) {
  var check = aceCentralValidateSession(sessionToken, 'tiktok', '');
  if (!check.success) return { success: false, __aceCentralError: true, code: check.code || 'AUTH', message: check.message };
  var name = String(method || '');
  var api = tkPublicApi_();
  if (!Object.prototype.hasOwnProperty.call(api, name)) return { success: false, __aceCentralError: true, code: 'NOT_FOUND', message: 'ไม่พบคำสั่ง ' + name };
  var callArgs = Array.isArray(args) ? args.slice(0, 10) : [];
  var user = { username: check.user.name, displayName: check.user.name, role: check.user.role };
  if (Object.prototype.hasOwnProperty.call(TK_USER_ARG_INDEX_, name)) {
    var index = TK_USER_ARG_INDEX_[name];
    while (callArgs.length <= index) callArgs.push(undefined);
    callArgs[index] = user;
  }
  if (name === 'logClientEvent') { callArgs[0] = user.role; callArgs[1] = user.displayName; }
  return globalThis[api[name]].apply(null, callArgs);
}
