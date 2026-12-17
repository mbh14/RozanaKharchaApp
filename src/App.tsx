import React,{useEffect,useRef,useState} from 'react';
import {ActivityIndicator,AppState,Image,Keyboard,KeyboardAvoidingView,Modal,Platform,Pressable,SafeAreaView,ScrollView,StatusBar,StyleSheet,Text,TextInput,View} from 'react-native';
import {Alert,Share,download} from './browser/actions';
import * as SecureStore from './browser/secrets';
import NetInfo from './browser/netinfo';
import {getLedgerStore,isPrimaryProfile,deletionBackups} from './storage';
import type {Stored,Conflict,BackupInfo,PendingReset,PendingDeletion,ResetBackup,CsvBackupFile} from './storage';
import {activeProfile,listProfiles,createProfile,renameProfile,selectProfile,awaitingPair,cloudLink,checkCloudLink,linkCloudProfile,discoverCloudProfiles,pinMeta,setPinMeta,retireProfile,canDeleteLocally,markProvisioningStarted} from './profiles';
import type {Profile,PinMeta} from './profiles';
import {pairingSlot,inviteSlotFor,cachedPin,rememberPin,forgetPin,unlockCachedPin,validPin,parsePinMeta} from './pin';
import {deviceCsv} from './csv';
import {writeCsvBackup,verifyCsvBackup,shareCsvBackup} from './csvFiles';
import type {Day,Days,Entry,Kind,ReportPeriod,DateRange,TrendBucket} from './ledger';
import {aggregateRange,reportRange,validateRange,trendBuckets,trendCeiling,batchKey,savedBatchDetails,batchContext,batches,blank,clone,dateKey,decodeCloudDay,decodeCloudLedger,displayDate,finishBatch,makeEntry,money,nextBatch,openingAt,parseAmount,reconcile,sameContent,stepDate,sums,validDate,validateDay} from './ledger';

const endpointSlot='rk-pwa-sync-endpoint';
function configuredEndpoint(){const url=localStorage.getItem(endpointSlot)||'';if(!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url))throw Error('Enter the Apps Script deployment URL in Settings first.');return url;}
const KEY=pairingSlot('primary');
const C={ink:'#123047',muted:'#52697b',line:'#d9e5ed',bg:'#eaf2f8',white:'#fff',green:'#08765b',greenLight:'#e0f7ed',red:'#b52e3b',redLight:'#fff0f1',navy:'#14374f',gold:'#99650c'};
type Tone='nav'|'primary'|'danger'|'income'|'quiet';
type Dialog='key'|'invite'|'date'|'opening'|'edit'|null;
type Tab='ledger'|'logbook'|'totals'|'settings';
type Snapshot={days:Days;records:Stored[]};
class ApiError extends Error{constructor(public code:string){super(code);}}
async function api(version:1|2,op:string,extra:Record<string,unknown>={}){
 const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),25000);
 try{
  const response=await fetch(configuredEndpoint(),{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({api:version,op,...extra}),signal:controller.signal});
  const text=await response.text();let result:any;
  try{result=JSON.parse(text);}catch{throw new ApiError('API_NOT_DEPLOYED');}
  if(!result||result.api!==version)throw new ApiError('API_NOT_DEPLOYED');
  if(result.ok!==true)throw new ApiError(String(result.error||'SYNC_REQUEST_FAILED'));
  return result;
 }finally{clearTimeout(timeout);}
}
function cloudDay(value:unknown):Day{
 try{return decodeCloudDay(value);}catch{throw new ApiError('INVALID_CLOUD_DATA');}
}
function cloudLedger(value:unknown):Days{
 try{return decodeCloudLedger(value);}catch{throw new ApiError('INVALID_CLOUD_DATA');}
}
function Btn({label,onPress,tone='nav',disabled=false,small=false,style}:{label:string;onPress:()=>void;tone?:Tone;disabled?:boolean;small?:boolean;style?:any}){
 const solid=tone==='primary'||tone==='danger'||tone==='income';const color=tone==='primary'||tone==='income'?C.green:tone==='danger'?C.red:tone==='quiet'?'#edf3f8':'#fff';
 return <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={({pressed})=>[S.button,small&&S.smallButton,{backgroundColor:color,borderColor:solid?color:C.line,borderBottomColor:solid?(tone==='danger'?'#8d2632':'#04533f'):'#c5d5e1'},disabled&&S.disabled,pressed&&{transform:[{translateY:2}],borderBottomWidth:1},style]}><Text style={[S.buttonText,{color:solid?'#fff':C.ink}]}>{label}</Text></Pressable>;
}
const CHART_HEIGHT=112;
const axisAmount=(cents:number)=>new Intl.NumberFormat('en-PK',{notation:'compact',maximumFractionDigits:1}).format(cents/100);
const shortDate=(d:string)=>new Date(d+'T12:00:00').toLocaleDateString('en-GB',{day:'numeric',month:'short'});
function TrendChart({days,start,end}:{days:Days;start:string;end:string}){
 const {buckets,groupDays}=trendBuckets(days,start,end);
 const [active,setActive]=useState<number|null>(null);
 const selected=active===null?null:buckets[active];
 const max=trendCeiling(buckets),hasActivity=buckets.some(b=>b.income>0||b.expense>0);
 const groupLabel=(b:TrendBucket)=>displayDate(b.start)+(b.end===b.start?'':' – '+displayDate(b.end));
 return <View style={S.trendCard}>
  <View style={S.trendHeading}><View><Text style={S.trendTitle}>Income & expense trend</Text><Text style={S.trendHint}>{groupDays===1?'Each day':groupDays+'-day groups'} · PKR</Text></View><View style={S.trendLegend}><View style={S.legendItem}><View style={[S.legendDot,{backgroundColor:'#6cdeb0'}]}/><Text style={S.trendHint}>Aamdani</Text></View><View style={S.legendItem}><View style={[S.legendDot,{backgroundColor:'#f38a96'}]}/><Text style={S.trendHint}>Kharcha</Text></View></View></View>
  {!hasActivity?<View style={S.trendEmpty}><Text style={S.trendHint}>No income or expenses in this range.</Text></View>:<>
   <View style={S.chartRow}>
    <View style={S.axisLabels}><Text style={S.axisText}>{axisAmount(max)}</Text><Text style={S.axisText}>{axisAmount(max/2)}</Text><Text style={S.axisText}>0</Text></View>
    <View style={S.chartPlot}>
     <View pointerEvents="none" style={S.chartGrid}><View style={S.chartGridLine}/><View style={S.chartGridLine}/><View style={S.chartGridLine}/></View>
     {buckets.map((bucket,i)=><Pressable key={bucket.start} accessibilityRole="button" accessibilityLabel={groupLabel(bucket)+', aamdani '+money(bucket.income)+', kharcha '+money(bucket.expense)} accessibilityState={{selected:active===i}} onPress={()=>setActive(old=>old===i?null:i)} style={[S.chartGroup,active===i&&S.chartGroupActive]}>
      <View style={S.chartBarPair}>
       {([['income',bucket.income],['expense',bucket.expense]] as const).map(([kind,value])=><View key={kind} style={S.barSlot}>{value>0&&<View style={[S.chartBar,kind==='income'?S.chartIncome:S.chartExpense,{height:value/max*CHART_HEIGHT}]}><View style={S.barHighlight}/></View>}</View>)}
      </View>
     </Pressable>)}
    </View>
   </View>
   <View style={S.chartDateRow}><View style={S.axisSpace}/><View style={[S.chartDates,{justifyContent:buckets.length===1?'center':'space-between'}]}>{buckets.filter((_,i)=>i===0||i===Math.floor(buckets.length/2)||i===buckets.length-1).map(b=><Text key={b.start} style={S.chartDate}>{shortDate(b.start)}</Text>)}</View></View>
   {selected?<View style={S.chartSelection}><Text style={S.trendHint}>{groupLabel(selected)}</Text><View style={S.balanceRow}><Text style={[S.trendHint,{color:'#a8f4d2',flex:1}]}>+ {money(selected.income)}</Text><Text style={[S.trendHint,{color:'#ffc2c8',flex:1,textAlign:'right'}]}>− {money(selected.expense)}</Text></View></View>:<Text style={[S.trendHint,{textAlign:'center'}]}>Tap a bar group for exact amounts.</Text>}
  </>}
 </View>;
}
function SettingSection({title,detail,initialOpen=false,children}:{title:string;detail?:string;initialOpen?:boolean;children:React.ReactNode}){
 const [open,setOpen]=useState(initialOpen);
 return <View style={S.settingSection}>
  <Pressable accessibilityRole="button" accessibilityLabel={title+(detail?', '+detail:'')} accessibilityState={{expanded:open}} onPress={()=>{Keyboard.dismiss();setOpen(v=>!v);}} style={({pressed})=>[S.settingSectionHeader,pressed&&{backgroundColor:'#e5eef5'}]}>
   <Text style={S.settingChevron}>{open?'▾':'▸'}</Text><Text style={S.settingSectionTitle}>{title}</Text>{!!detail&&<Text style={S.settingDetail} numberOfLines={1}>{detail}</Text>}
  </Pressable>
  {open&&<View style={S.settingSectionContent}>{children}</View>}
 </View>;
}
type ProfileRegistry={profiles:Profile[];active:Profile};
type GateInfo={meta:PinMeta;key:string;online:boolean;local:boolean};
function pinErrorText(error:unknown){
 if(error instanceof ApiError){
  if(error.code==='PIN_INCORRECT')return 'Incorrect PIN.';
  if(error.code==='PIN_LOCKED')return 'Too many attempts. Try again in 30 seconds.';
  if(error.code==='DEVICE_AUTH_REQUIRED')return 'Pairing key is incorrect.';
  if(error.code==='PROFILE_DELETED')return 'This profile has been deleted from the cloud.';
  if(error.code==='PIN_REQUIRED')return 'Enter the profile PIN.';
  return 'Could not verify the profile online. Check the connection and retry.';
 }
 return error instanceof Error?error.message:'Could not open the profile.';
}
function ProfileGate({profile,profiles,onUnlock,onSwitch}:{profile:Profile;profiles:Profile[];onUnlock:(pin:string)=>void;onSwitch:(id:string)=>void}){
 const [info,setInfo]=useState<GateInfo|null>(null),[error,setError]=useState(''),[pin,setPin]=useState(''),[keyInput,setKeyInput]=useState(''),[busy,setBusy]=useState(true);
 const alive=useRef(true);
 const legacy=isPrimaryProfile(profile.id);
 async function inspect(){
  setBusy(true);setError('');
  try{
   const key=await SecureStore.getItemAsync(pairingSlot(profile.id))||'';
   const cache=await cachedPin(profile.id);
   let meta=pinMeta(profile.id),local=cache?.source==='local';
   const network=await NetInfo.fetch(),online=network.isConnected===true&&network.isInternetReachable!==false;
   if(key&&online){
    try{
     const status=await api(legacy?1:2,'pinStatus',{key});
     if(!legacy){checkCloudLink(profile.id,status.profile?.id);linkCloudProfile(profile.id,status.profile.id);}
     const remote=parsePinMeta(status);
     // A locally configured PIN waiting for a newly provisioned cloud record
     // remains mandatory until the app has successfully synchronized it.
     if(!remote.pinRequired&&local&&cache){meta={pinRequired:true,pinVersion:cache.version};}
     else{meta=remote;local=false;if(!meta.pinRequired&&cache)await forgetPin(profile.id);}
     setPinMeta(profile.id,meta);
    }catch(e){
     if(e instanceof ApiError&&e.code==='PROFILE_DELETED'){
      // Let the unlocked app receive the cloud tombstone and back up locally,
      // but do not expose a protected ledger before its cached PIN is checked.
      if(!meta.pinRequired&&!cache){if(alive.current)onUnlock('');return;}
     }else if(e instanceof ApiError&&e.code==='DEVICE_AUTH_REQUIRED'){
      if(!meta.pinRequired&&!cache){if(alive.current)onUnlock('');return;}
     }else if(!cache&&meta.pinRequired)throw e;
    }
   }
   if(cache&&!meta.pinRequired&&(!key||!online||local))meta={pinRequired:true,pinVersion:cache.version};
   if(!alive.current)return;
   if(!meta.pinRequired){onUnlock('');return;}
   setInfo({meta,key,online,local:!!local});
  }catch(e){if(alive.current)setError(pinErrorText(e));}
  finally{if(alive.current)setBusy(false);}
 }
 useEffect(()=>{alive.current=true;void inspect();return()=>{alive.current=false;};},[]);
 async function unlock(){
  if(!info||busy||!validPin(pin))return;
  setBusy(true);setError('');
  try{
   const key=info.key||keyInput.trim();
   if(key&&info.online&&!info.local){
    try{
     const status=await api(legacy?1:2,'pinVerify',{key,pin});
     if(!legacy){checkCloudLink(profile.id,status.profile?.id);linkCloudProfile(profile.id,status.profile.id);}
     const remote=parsePinMeta(status);setPinMeta(profile.id,remote);
     if(remote.pinRequired)await rememberPin(profile.id,pin,remote.pinVersion,'cloud');
     else await forgetPin(profile.id);
     if(!info.key)await SecureStore.setItemAsync(pairingSlot(profile.id),key);
     if(alive.current)onUnlock(remote.pinRequired?pin:'');
     return;
    }catch(e){
     // A deleted remote profile still needs a local backup; only an already
     // verified cached PIN can unlock that old local copy.
     if(!(e instanceof ApiError&&['PROFILE_DELETED','PROFILE_DELETE_PENDING'].includes(e.code)))throw e;
    }
   }
   await unlockCachedPin(profile.id,pin,info.meta.pinVersion);
   if(alive.current)onUnlock(pin);
  }catch(e){if(alive.current)setError(pinErrorText(e));}
  finally{if(alive.current)setBusy(false);}
 }
 return <SafeAreaView style={S.safe}><ScrollView contentContainerStyle={[S.scroll,{flexGrow:1,justifyContent:'center'}]} keyboardShouldPersistTaps="handled">
  <View style={S.card}><View style={S.cardPad}>
   <Text style={S.title}>{profile.name}</Text>
   {busy&&!info?<ActivityIndicator color={C.green}/>:info?<><Text style={S.sectionTitle}>Unlock profile</Text><Text style={S.hint}>{info.online?'Enter the profile PIN.':'Offline · use the last verified PIN.'}</Text>
   {!info.key&&info.online&&!info.local&&<TextInput accessibilityLabel="Profile pairing key" placeholder="Pairing key (first connection)" value={keyInput} onChangeText={setKeyInput} secureTextEntry autoCapitalize="none" autoCorrect={false} style={S.input}/>}
   <TextInput accessibilityLabel="Profile PIN" placeholder="PIN" value={pin} onChangeText={v=>setPin(v.replace(/[^0-9]/g,'').slice(0,8))} maxLength={8} secureTextEntry keyboardType="number-pad" style={S.input}/>
   <Btn label={busy?'Unlocking…':'Unlock'} tone="primary" disabled={busy||!validPin(pin)} onPress={()=>void unlock()}/></>:<Btn label="Retry" onPress={()=>void inspect()}/>}
   {!!error&&<Text accessibilityRole="alert" style={S.error}>{error}</Text>}
  </View></View>
  {profiles.length>1&&<View style={S.card}><View style={S.cardPad}><Text style={S.sectionTitle}>Select another profile</Text>{profiles.filter(p=>p.id!==profile.id).map(p=><Btn key={p.id} label={p.name} onPress={()=>onSwitch(p.id)} disabled={busy}/>)}</View></View>}
 </ScrollView></SafeAreaView>;
}
function App(){
 const [registry,setRegistry]=useState<ProfileRegistry|null>(null),[profileFatal,setProfileFatal]=useState(''),[session,setSession]=useState<{id:string;pin:string}|null>(null);
 function reloadProfiles(){setRegistry({profiles:listProfiles(),active:activeProfile()});}
 useEffect(()=>{try{reloadProfiles();}catch(e){setProfileFatal('Could not open profiles. '+String(e));}},[]);
 if(profileFatal)return <SafeAreaView style={S.loading}><Text style={S.title}>Profiles unavailable</Text><Text style={S.muted}>{profileFatal}</Text></SafeAreaView>;
 if(!registry)return <SafeAreaView style={S.loading}><ActivityIndicator size="large" color={C.green}/><Text style={S.muted}>Opening profiles…</Text></SafeAreaView>;
 const changeProfile=(id:string)=>{selectProfile(id);setSession(null);reloadProfiles();};
 const addProfile=(name:string,mode:'new'|'pair')=>{createProfile(name,mode);setSession(null);reloadProfiles();};
 const changeName=(name:string)=>{renameProfile(registry.active.id,name);reloadProfiles();};
 if(session?.id!==registry.active.id)return <ProfileGate key={registry.active.id} profile={registry.active} profiles={registry.profiles} onUnlock={pin=>setSession({id:registry.active.id,pin})} onSwitch={changeProfile}/>;
 return <LedgerApp key={registry.active.id} profile={registry.active} profiles={registry.profiles} sessionPin={session.pin} onPinChanged={pin=>setSession({id:registry.active.id,pin})} onLockProfile={()=>setSession(null)} onSelectProfile={changeProfile} onCreateProfile={addProfile} onRenameProfile={changeName} onRegistryChanged={reloadProfiles} onProfileRetired={()=>{setSession(null);reloadProfiles();}}/>;
}
type LedgerAppProps={profile:Profile;profiles:Profile[];sessionPin:string;onPinChanged:(pin:string)=>void;onLockProfile:()=>void;onSelectProfile:(id:string)=>void;onCreateProfile:(name:string,mode:'new'|'pair')=>void;onRenameProfile:(name:string)=>void;onRegistryChanged:()=>void;onProfileRetired:()=>void};
function LedgerApp({profile,profiles,sessionPin,onPinChanged,onLockProfile,onSelectProfile,onCreateProfile,onRenameProfile,onRegistryChanged,onProfileRetired}:LedgerAppProps){
 const store=getLedgerStore(profile.id);
 const legacy=isPrimaryProfile(profile.id),keySlot=pairingSlot(profile.id),inviteSlot=inviteSlotFor(profile.id);
 const pinRef=useRef(sessionPin);pinRef.current=sessionPin;
 const [secret,setSecret]=useState('');
 const [backupList,setBackupList]=useState<BackupInfo[]|null>(null),[resetting,setResetting]=useState(false);
 const resetLock=useRef(false);
 const [pinDialog,setPinDialog]=useState<'set'|'remove'|null>(null),[oldPin,setOldPin]=useState(''),[newPin,setNewPin]=useState(''),[confirmPin,setConfirmPin]=useState(''),[pinBusy,setPinBusy]=useState(false),[pinError,setPinError]=useState('');
 const [deleting,setDeleting]=useState(false),[archiveList,setArchiveList]=useState<ResetBackup[]|null>(null);
 const [archiveUnlock,setArchiveUnlock]=useState<{backup:ResetBackup;file:CsvBackupFile}|null>(null),[archivePin,setArchivePin]=useState(''),[archiveError,setArchiveError]=useState('');
 const credentialsReady=useRef(false),inviteRef=useRef('');
 const discoveryLock=useRef(false),[discovering,setDiscovering]=useState(false),[discoveryStatus,setDiscoveryStatus]=useState('');
 const [profileDialog,setProfileDialog]=useState(false),[profileName,setProfileName]=useState(''),[profileMode,setProfileMode]=useState<'create'|'rename'>('create'),[profileError,setProfileError]=useState('');
 const scrollRef=useRef<React.ComponentRef<typeof ScrollView>>(null),nameRef=useRef<React.ComponentRef<typeof TextInput>>(null);
 const [snapshot,setSnapshot]=useState<Snapshot>({days:{},records:[]});
 const [loading,setLoading]=useState(true),[fatal,setFatal]=useState('');
 const [selected,setSelected]=useState(dateKey(new Date())),[period,setPeriod]=useState<ReportPeriod>('day');
 const [customRange,setCustomRange]=useState<DateRange|null>(null);
 const [rangeFrom,setRangeFrom]=useState(dateKey(new Date())),[rangeTo,setRangeTo]=useState(dateKey(new Date())),[rangeError,setRangeError]=useState('');
 const [name,setName]=useState(''),[amount,setAmount]=useState(''),[kind,setKind]=useState<Kind>('expense');
 const draftRef=useRef(false);draftRef.current=!!(name.trim()||amount.trim());
 const [expandedDays,setExpandedDays]=useState<string[]>([]),[expanded,setExpanded]=useState<string[]>([]),[editing,setEditing]=useState<number|null>(null),[tab,setTab]=useState<Tab>('ledger');
 const [keyboardVisible,setKeyboardVisible]=useState(false),[openingExpanded,setOpeningExpanded]=useState(false);
 const [message,setMessage]=useState(''),[notice,setNotice]=useState('');
 const [connected,setConnected]=useState(false),[syncing,setSyncing]=useState(false),[syncStatus,setSyncStatus]=useState('Stored on this device');
 const [hasKey,setHasKey]=useState(false),[dialog,setDialog]=useState<Dialog>(null),[dialogValue,setDialogValue]=useState(''),[editName,setEditName]=useState(''),[editKind,setEditKind]=useState<Kind>('expense'),[editId,setEditId]=useState('');
 const keyRef=useRef(''),syncLock=useRef(false),ready=useRef(false),connectionRef=useRef<boolean|null>(null),timer=useRef<ReturnType<typeof setTimeout>|null>(null),alive=useRef(true);
 const refresh=()=>{if(alive.current)setSnapshot(store.state());};
 const queueSync=()=>{if(timer.current)clearTimeout(timer.current);timer.current=setTimeout(()=>{void syncNow();},950);};
 function syncMessage(e:unknown){
  if(e instanceof ApiError){if(['PIN_REQUIRED','PIN_INCORRECT','PIN_LOCKED'].includes(e.code))return pinErrorText(e);
   if(e.code==='PROFILE_DELETED')return 'Profile deleted in the cloud. Local backup required before removal.';
   if(e.code==='PROFILE_DELETE_PENDING')return 'Profile deletion pending. Reconnect to retry.';
   if(e.code==='PROFILE_DELETE_UNAVAILABLE')return 'Google Drive could not safely trash this Sheet.';
   if(e.code==='DEVICE_AUTH_REQUIRED')return 'Pairing key incorrect. Open Sync settings.';
   if(e.code==='API_NOT_DEPLOYED')return legacy?'Mobile sync API not deployed yet.':'Profile sync backend not deployed yet. Local data is safe.';
   if(e.code==='INVALID_INVITE'||e.code==='INVITE_USED')return 'Setup code invalid, expired or already used.';
   if(e.code==='PROVISION_PENDING_REVIEW')return 'Sheet setup needs owner review. Local data is safe.';
   if(e.code==='PROFILE_LIMIT'||e.code==='INVITE_LIMIT')return 'Cloud profile/setup limit reached.';
   if(e.code==='INVALID_CLOUD_DATA')return 'Sheet record could not be validated. Local data is safe.';
   if(e.code==='INVALID_REQUEST')return 'Sheet rejected a record. Local data is safe.';
   if(e.code==='RESET_PENDING')return 'Cloud reset pending; reconnect to finish. Local backup retained.';
   if(e.code==='RESET_EPOCH_MISMATCH'||e.code==='RESET_CONFLICT')return 'Ledger changed since backup. Sync and try again.';
   return 'Sheet sync not completed; local data is safe.';}
  return 'Could not reach Google Sheets. Local data is safe.';
 }
 function verifyCloud(result:any){
  if(!legacy){
   const id=result.profile?.id;
   if(typeof id!=='string')throw new ApiError('INVALID_CLOUD_DATA');
   linkCloudProfile(profile.id,id);
  }
 }
 async function ledgerApi(key:string,op:'pull'|'push'|'resetPreview'|'reset'|'deletePreview'|'deleteProfile',extra:Record<string,unknown>={}){
  const result=await api(legacy?1:2,op,{key,pin:pinRef.current,...extra});
  verifyCloud(result);
  return result;
 }
 async function synchronizePin(key:string){
  const status=await api(legacy?1:2,'pinStatus',{key});
  const remote=parsePinMeta(status),cache=await cachedPin(profile.id);
  if(remote.pinRequired){
   if(!pinRef.current)throw new ApiError('PIN_REQUIRED');
   const verified=parsePinMeta(await api(legacy?1:2,'pinVerify',{key,pin:pinRef.current}));
   await rememberPin(profile.id,pinRef.current,verified.pinVersion,'cloud');setPinMeta(profile.id,verified);
  }else if(cache?.source==='local'&&pinRef.current){
   const next=parsePinMeta(await api(legacy?1:2,'pinSet',{key,oldPin:'',newPin:pinRef.current}));
   await rememberPin(profile.id,pinRef.current,next.pinVersion,'cloud');setPinMeta(profile.id,next);
  }else{
   setPinMeta(profile.id,remote);if(cache)await forgetPin(profile.id);
   if(pinRef.current){pinRef.current='';onPinChanged('');}
  }
 }
 function openPinDialog(mode:'set'|'remove'){setOldPin('');setNewPin('');setConfirmPin('');setPinError('');setPinDialog(mode);}
 async function savePin(){
  if(pinBusy||syncLock.current||!pinDialog)return;
  const remove=pinDialog==='remove',value=remove?null:newPin;
  if(!remove&&(!validPin(newPin)||newPin!==confirmPin)){setPinError('Enter matching PINs of 4–8 digits.');return;}
  if(pinRef.current&&oldPin!==pinRef.current){setPinError('Incorrect current PIN.');return;}
  syncLock.current=true;setPinBusy(true);
  try{
   const key=keyRef.current;
   if(key){
    if(connectionRef.current===false)throw Error('Connect to the internet to change a synced profile PIN.');
    const meta=parsePinMeta(await api(legacy?1:2,'pinSet',{key,oldPin,newPin:value}));
    if(value)await rememberPin(profile.id,value,meta.pinVersion,'cloud');else await forgetPin(profile.id);
    setPinMeta(profile.id,meta);
   }else{
    if(legacy||cloudLink(profile.id)||awaitingPair(profile.id))throw Error('Connect this profile before changing its PIN.');
    const version=pinMeta(profile.id).pinVersion+1;
    if(value)await rememberPin(profile.id,value,version,'local');else await forgetPin(profile.id);
    setPinMeta(profile.id,{pinRequired:!!value,pinVersion:version});
   }
   pinRef.current=value||'';onPinChanged(value||'');setPinDialog(null);setOldPin('');setNewPin('');setConfirmPin('');
  }catch(e){setPinError(pinErrorText(e));}
  finally{syncLock.current=false;setPinBusy(false);}
 }
 function createDeletionArchive(target:Profile,remote?:{days:Days;csv:string},reason:'profile-delete'|'remote-delete'=remote?'profile-delete':'remote-delete'){
  const targetStore=getLedgerStore(target.id);
  const files=[writeCsvBackup('device',deviceCsv(targetStore.state().days))];
  if(remote)files.unshift(writeCsvBackup('sheet',remote.csv));
  if(!files.every(verifyCsvBackup))throw Error('CSV backup could not be verified. Nothing was deleted.');
  return targetStore.createResetBackup(target.name,remote?.days??null,reason,files,pinMeta(target.id).pinRequired);
 }
 async function retireLocal(target:Profile,pending:PendingDeletion){
  const targetStore=getLedgerStore(target.id);
  targetStore.retireWithBackup(pending,verifyCsvBackup);
  retireProfile(target.id,pending.backupId);
  // Revoke the device's pairing and invite credentials. Keep only the encrypted
  // cached PIN if needed to export a protected archive, never a live ledger key.
  await Promise.allSettled([SecureStore.deleteItemAsync(pairingSlot(target.id)),SecureStore.deleteItemAsync(inviteSlotFor(target.id))]);
  if(!alive.current)return;
  if(target.id===profile.id)onProfileRetired();else onRegistryChanged();
 }
 async function retireRemoteProfile(target:Profile){
  if(isPrimaryProfile(target.id))return;
  if(target.id===profile.id&&draftRef.current){
   setSyncStatus('Profile deleted in cloud. Add or clear unfinished input, then sync to back up and remove it.');
   return;
  }
  const targetStore=getLedgerStore(target.id);
  if(targetStore.pendingReset())targetStore.cancelPendingReset();
  let pending=targetStore.pendingDeletion();
  if(!pending)pending={backupId:createDeletionArchive(target),epoch:targetStore.epoch(),cloud:false};
  await retireLocal(target,pending);
 }
 async function finishDeletion(key:string,pending:PendingDeletion){
  store.stageDeletion(pending,verifyCsvBackup);
  if(pending.cloud&&!store.retiredBackup()){
   if(!key||connectionRef.current===false)throw Error('Reconnect this profile to finish deletion.');
   try{
    const result=await ledgerApi(key,'deleteProfile',pending);
    if(result.deleted!==true)throw new ApiError('INVALID_CLOUD_DATA');
   }catch(e){
    if(e instanceof ApiError&&['RESET_CONFLICT','RESET_EPOCH_MISMATCH'].includes(e.code)){store.cancelPendingDeletion();throw e;}
    if(!(e instanceof ApiError&&e.code==='PROFILE_DELETED'))throw e;
   }
  }
  await retireLocal(profile,pending);
 }
 async function deleteCurrentProfile(expectLocal:boolean){
  if(legacy||syncLock.current||resetLock.current||draftRef.current)return;
  if(!credentialsReady.current){Alert.alert('Please wait','Profile connection status is not available yet.');return;}
  syncLock.current=true;resetLock.current=true;setDeleting(true);setSyncing(true);
  try{
   if(store.pendingReset())throw Error('Finish the pending reset before deleting this profile.');
   let pending=store.pendingDeletion();
   const key=keyRef.current;
   if(expectLocal&&(pending?pending.cloud:!canDeleteLocally(profile.id,!!key)))throw Error('This profile’s connection status changed. Review deletion again.');
   if(!pending&&key){
    if(connectionRef.current===false)throw Error('Connect to the internet to back up this Google Sheet.');
    const result=await ledgerApi(key,'deletePreview');
    const epoch=checkedEpoch(result.epoch,true);
    if(epoch!==store.epoch())throw Error('Sync the latest cloud ledger before deleting.');
    if(typeof result.csv!=='string'||!result.csv.startsWith('"Date",')||
       typeof result.csvHash!=='string'||! /^[a-f0-9]{64}$/.test(result.csvHash)||
       typeof result.token!=='string'||! /^[a-f0-9]{64}$/.test(result.token))throw new ApiError('INVALID_CLOUD_DATA');
    const backupId=createDeletionArchive(profile,{days:cloudLedger(result.days),csv:result.csv});
    pending={backupId,epoch,cloud:true,token:result.token,csvHash:result.csvHash};
   }else if(!pending){
    // Owner credentials and unused invitations do not mean this profile
    // has a Sheet. Never issue a cloud request for a purely local deletion.
    if(!canDeleteLocally(profile.id,!!key))throw Error('This profile has cloud history or an unresolved setup attempt. Reconnect before deleting.');
    pending={backupId:createDeletionArchive(profile,undefined,'profile-delete'),epoch:store.epoch(),cloud:false};
   }
   await finishDeletion(key,pending);
   Alert.alert('Profile removed','Verified CSV backup saved on this device. Open Settings → Profile deletion backups to export it.');
  }catch(e){
   if(e instanceof ApiError&&e.code==='PROFILE_DELETED'){
    try{await retireRemoteProfile(profile);return;}catch(backupError){e=backupError;}
   }
   const reason=e instanceof ApiError?syncMessage(e):e instanceof Error?e.message:String(e);
   if(alive.current){setSyncStatus(store.pendingDeletion()?'Deletion pending · reconnect to retry':reason);Alert.alert('Profile not removed',reason+' Existing local records have not been discarded.');}
  }finally{syncLock.current=false;resetLock.current=false;if(alive.current){setDeleting(false);setSyncing(false);refresh();}}
 }
 function confirmDeleteProfile(){
  if(Platform.OS==='web'){Alert.alert('Use the Android app','Profile removal is disabled in the web preview until backup verification is tested on iPhone.');return;}
  if(legacy)return;
  if(syncLock.current||resetLock.current){Alert.alert('Please wait','Sync is in progress.');return;}
  if(!requireEmptyInput())return;
  if(!credentialsReady.current){Alert.alert('Please wait','Profile connection status is not available yet.');return;}
  const pending=store.pendingDeletion();
  const local=pending?!pending.cloud:canDeleteLocally(profile.id,!!keyRef.current);
  if(!local&&!keyRef.current){Alert.alert('Reconnect first','This profile has cloud history or an unresolved setup attempt. Reconnect before deleting.');return;}
  const details=local?'A CSV of this device’s records must be saved and verified first. This removes only the local profile. No internet connection or Google Sheet is required.':'A CSV of the Google Sheet and a CSV of this device’s records must be saved and verified first. The profile will be removed, its Sheet moved to Google Drive Trash, and other devices will remove it after making their own local backup.';
  Alert.alert('Delete '+profile.name+'?',details+' Hashim and other profiles are unaffected. Exported CSV files are not protected by the PIN.',[{text:'Cancel',style:'cancel'},{text:'Back up & delete',style:'destructive',onPress:()=>void deleteCurrentProfile(local)}]);
 }
 function showDeletionBackups(){
  try{setArchiveList(deletionBackups());}catch(e){Alert.alert('Backups unavailable',e instanceof Error?e.message:String(e));}
 }
 async function exportDeletionBackup(backup:ResetBackup,file:CsvBackupFile){
  try{
   const cache=await cachedPin(backup.profileId);
   if((cache||backup.pinProtected)&&backup.profileId!==profile.id){
    if(!cache)throw Error('This backup is PIN-protected. Export it from the device where the PIN was verified.');
    setArchivePin('');setArchiveError('');setArchiveUnlock({backup,file});return;
   }
   await shareCsvBackup(file);
  }catch(e){Alert.alert('Backup export unavailable',e instanceof Error?e.message:String(e));}
 }
 async function unlockArchive(){
  if(!archiveUnlock)return;
  try{
   const cache=await cachedPin(archiveUnlock.backup.profileId);
   if(!cache)throw Error('PIN not verified on this device.');
   await unlockCachedPin(archiveUnlock.backup.profileId,archivePin,cache.version);
   const file=archiveUnlock.file;setArchiveUnlock(null);setArchivePin('');await shareCsvBackup(file);
  }catch(e){setArchiveError(e instanceof Error?e.message:String(e));}
 }
 async function discoverProfiles(){
  if(!alive.current||!credentialsReady.current||!ready.current||discoveryLock.current||connectionRef.current===false)return;
  discoveryLock.current=true;setDiscovering(true);
  try{
   const owner=await SecureStore.getItemAsync(KEY);
   if(!owner){if(alive.current)setDiscoveryStatus('Connect Hashim on this device to discover cloud profiles.');return;}
   const result=await api(2,'list',{ownerKey:owner});
   if(!alive.current)return;
   const added=discoverCloudProfiles(result.profiles);
   if(added)onRegistryChanged();
   const deleted=result.deletedProfileIds;
   if(deleted!==undefined){
    if(!Array.isArray(deleted)||deleted.some((id:unknown)=>typeof id!=='string'||!/^rk2p-[a-f0-9]{32}$/.test(id)))throw Error('Invalid deleted-profile list.');
    for(const p of listProfiles()){
     if(!alive.current)break;
     if(isPrimaryProfile(p.id)||!deleted.includes(cloudLink(p.id)))continue;
     if(p.id===profile.id){
      // The active sync loop handles its own tombstone without racing a write.
      if(!keyRef.current&&!syncLock.current){syncLock.current=true;try{await retireRemoteProfile(p);}finally{syncLock.current=false;}}
     }else await retireRemoteProfile(p);
    }
   }
   setDiscoveryStatus(added?added+' cloud profile(s) found.':'Cloud profiles up to date.');
  }catch(e){if(alive.current)setDiscoveryStatus('Could not refresh cloud profiles. Local profiles are unchanged.');}
  finally{discoveryLock.current=false;if(alive.current)setDiscovering(false);}
 }
 function checkedEpoch(value:unknown,required=false){
  if(value===undefined&&!required)return 0; // legacy server before any resets
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0)throw new ApiError('INVALID_CLOUD_DATA');
  return value;
 }
 function applyCloudEpoch(remoteEpoch:number){
  if(remoteEpoch<store.epoch())throw new ApiError('INVALID_CLOUD_DATA');
  if(remoteEpoch===store.epoch())return;
  // Each device backs up its own unsynced records before accepting a cloud reset.
  const id=store.createResetBackup(profile.name,null,'remote-reset');
  store.clearWithBackup(id,remoteEpoch);
  refresh();setExpandedDays([]);setExpanded([]);setEditing(null);setMessage('Cloud reset received · previous records backed up locally');
 }
 async function finishPendingReset(key:string,pending:PendingReset){
  // Never send a reset if the required local archive cannot be read.
  store.stageReset(pending);
  let result:any;
  try{result=await ledgerApi(key,'reset',pending);}
  catch(e){
   if(e instanceof ApiError&&(e.code==='RESET_CONFLICT'||e.code==='RESET_EPOCH_MISMATCH')){
    store.cancelPendingReset(); // server definitively rejected this request
    throw e;
   }
   throw e; // uncertain network outcome: keep pending for idempotent retry
  }
  const nextEpoch=checkedEpoch(result.epoch,true);
  if(nextEpoch!==pending.epoch+1)throw new ApiError('INVALID_CLOUD_DATA');
  store.clearWithBackup(pending.backupId,nextEpoch);
  refresh();setMessage('Reset complete · local backup saved');setNotice('');setExpandedDays([]);setExpanded([]);setEditing(null);
 }
 async function resetProfile(){
  if(syncLock.current||resetLock.current)return;
  resetLock.current=true;syncLock.current=true;setResetting(true);setSyncing(true);
  try{
   if(store.pendingDeletion())throw Error('A profile deletion is pending.');
   const pending=store.pendingReset(),key=keyRef.current;
   if(pending){
    if(!key||connectionRef.current===false)throw Error('Reconnect this profile to finish the pending reset.');
    await finishPendingReset(key,pending);
   }else if(key){
    if(connectionRef.current===false)throw Error('Internet is required to reset a connected profile.');
    const remote=await ledgerApi(key,'resetPreview');
    const epoch=checkedEpoch(remote.epoch,true);
    if(epoch!==store.epoch())throw Error('The cloud ledger changed. Sync this profile first, then retry.');
    if(typeof remote.token!=='string'||! /^[a-f0-9]{64}$/.test(remote.token))throw new ApiError('INVALID_CLOUD_DATA');
    const days=cloudLedger(remote.days);
    const backupId=store.createResetBackup(profile.name,days,'manual-reset');
    const request={backupId,epoch,token:remote.token};
    store.stageReset(request);
    await finishPendingReset(key,request);
   }else{
    // A disconnected cloud-linked profile must not perform a local-only reset.
    if(legacy||cloudLink(profile.id)||awaitingPair(profile.id))throw Error('Connect this profile before clearing its synced ledger.');
    const id=store.createResetBackup(profile.name,null,'manual-reset');
    store.clearWithBackup(id,store.epoch());
    refresh();setMessage('Local reset complete · backup saved');setNotice('');setExpandedDays([]);setExpanded([]);setEditing(null);
   }
   clearEntry();setBackupList(store.backups());setSyncStatus(key?'Synced':'Local');
   Alert.alert('Reset complete','The selected profile was cleared. A verified backup is saved on this device under Local backups.');
  }catch(e){
   refresh();const message=e instanceof ApiError?syncMessage(e):e instanceof Error?e.message:'Reset could not be completed.';
   setSyncStatus(store.pendingReset()?'Reset pending · reconnect to retry':message);
   Alert.alert('Reset not completed',message+(store.pendingReset()?' Your verified local backup is saved. Keep the app installed and reconnect to finish.':' No unbacked local records were cleared.'));
  }finally{resetLock.current=false;syncLock.current=false;setResetting(false);setSyncing(false);refresh();}
 }
 function confirmReset(){
  if(Platform.OS==='web'){Alert.alert('Use the Android app','Clearing transactions is disabled in the web preview until backup verification is tested on iPhone.');return;}
  if(syncLock.current||resetting){Alert.alert('Please wait','Sync is in progress.');return;}
  if(name.trim()||amount.trim()){Alert.alert('Unadded transaction','Add or clear the unfinished entry before resetting.');return;}
  Alert.alert('Clear '+profile.name+' transactions?',
   'All entries and opening balances for this profile will be cleared. A verified local backup is required first. Connected devices will receive the reset; other profiles remain unchanged. Backups remain on this device.',
   [{text:'Cancel',style:'cancel'},{text:'Back up & reset',style:'destructive',onPress:()=>void resetProfile()}]);
 }
 function showBackups(){
  try{setBackupList(store.backups());}catch(e){Alert.alert('Local backups unavailable',e instanceof Error?e.message:String(e));}
 }
 async function exportBackup(id:string){
  try{const archive=store.backup(id);await Share.share({title:'Rozana Kharcha backup — '+profile.name,message:JSON.stringify(archive,null,2)});}
  catch(e){Alert.alert('Backup export unavailable','Your local backup has not been deleted.');}
 }
 async function syncNow(){
  if(!alive.current||!ready.current||!credentialsReady.current||syncLock.current)return;
  if(legacy&&!keyRef.current)return;
  if(connectionRef.current===false&&store.pendingDeletion()?.cloud!==false){if(alive.current)setSyncStatus('Offline · saved on device');return;}
  syncLock.current=true;if(alive.current){setSyncing(true);setSyncStatus('Syncing');}
  let key=keyRef.current;
  try{
   const pendingDelete=store.pendingDeletion();
   if(pendingDelete){await finishDeletion(key,pendingDelete);return;}
   const pendingReset=store.pendingReset();
   if(pendingReset){if(!key)throw Error('Reconnect this profile to finish its reset.');await finishPendingReset(key,pendingReset);}
   if(!key&&!legacy){
    if(cloudLink(profile.id)){setSyncStatus('Connect this profile with its pairing key');return;}
    const invite=inviteRef.current;
    if(awaitingPair(profile.id)&&!invite){setSyncStatus('Connect existing profile');return;}
    const owner=invite?null:await SecureStore.getItemAsync(KEY);
    if(!invite&&!owner){setSyncStatus('Local profile · enter setup code to sync');return;}
    if(connectionRef.current!==true){setSyncStatus('Local profile · waiting for internet');return;}
    markProvisioningStarted(profile.id);
    const provision=await api(2,'create',{requestId:profile.id,name:profile.name,...(invite?{invite}:{ownerKey:owner})});
    if(!/^rk2_[a-f0-9]{64}$/.test(provision.pairingKey)||typeof provision.profile?.id!=='string')throw new ApiError('INVALID_CLOUD_DATA');
    checkCloudLink(profile.id,provision.profile.id);
    await SecureStore.setItemAsync(keySlot,provision.pairingKey);
    key=provision.pairingKey;keyRef.current=key;setHasKey(true);verifyCloud(provision);
    if(invite){inviteRef.current='';await SecureStore.deleteItemAsync(inviteSlot);}
   }
   await synchronizePin(key);
   const result=await ledgerApi(key,'pull');
   const remote=cloudLedger(result.days);
   applyCloudEpoch(checkedEpoch(result.epoch));
   for(const [date,p] of Object.entries(remote)){
    const r=store.row(date);
    if(!r){store.receive(date,p);continue;}
    const local=store.read(r);
    if(r.conflict){
      if(sameContent(local,p))store.receive(date,p);else store.markConflict(date,p);
      continue;
    }
    const decision=reconcile(local,!!r.dirty,p);
    if(decision==='receive'||decision==='clean'){if(!sameContent(local,p)||local.revision!==p.revision||r.dirty)store.receive(date,p);}
    if(decision==='conflict')store.markConflict(date,p);
   }
   for(const r of store.rows())if(!remote[r.date]&&store.read(r).revision>0)store.markConflict(r.date,null);
   refresh();
   const pending=store.rows().filter(r=>r.dirty&&!r.conflict);
   for(const q of pending){
    const r=store.row(q.date);if(!r?.dirty||r.conflict)continue;
    const local=store.read(r);
    const decision=reconcile(local,true,remote[r.date]??null);
    if(decision==='clean'&&remote[r.date]){store.acknowledge(r.date,remote[r.date],r.generation);continue;}
    if(decision==='conflict'){store.markConflict(r.date,remote[r.date]??null);continue;}
    try{
     const res=await ledgerApi(key,'push',{date:r.date,day:local,expectedRevision:local.revision,epoch:store.epoch()});
     const saved=cloudDay(res.day);
     if(!sameContent(local,saved)||saved.revision!==local.revision+1)throw new ApiError('INVALID_CLOUD_DATA');
     store.acknowledge(r.date,saved,r.generation);
    }catch(e){
     if(e instanceof ApiError&&e.code==='REVISION_CONFLICT'){
      const newer=await ledgerApi(key,'pull');
      const newerDays=cloudLedger(newer.days),newerEpoch=checkedEpoch(newer.epoch);
      if(newerEpoch!==store.epoch()){applyCloudEpoch(newerEpoch);return;}
      const actual=newerDays[r.date]??null;
      const current=store.row(r.date);
      if(current&&actual&&sameContent(store.read(current),actual))store.receive(r.date,actual);else store.markConflict(r.date,actual);
     }else throw e;
    }
    refresh();
   }
   const final=store.rows();const conflicts=final.filter(r=>r.conflict).length,waiting=final.filter(r=>r.dirty).length;
   if(alive.current)setSyncStatus(conflicts?conflicts+' day(s) need review':waiting?'Saved locally · sync pending':'Synced');
  }catch(e){if(alive.current){if(e instanceof ApiError&&['PIN_REQUIRED','PIN_INCORRECT','PIN_LOCKED'].includes(e.code)){onLockProfile();return;}if(e instanceof ApiError&&e.code==='PROFILE_DELETED'){try{await retireRemoteProfile(profile);}catch(backupError){setSyncStatus('Local backup failed. Profile retained. '+String(backupError));}return;}setSyncStatus(store.pendingReset()?'Reset pending · reconnect to retry':syncMessage(e));}}
  finally{syncLock.current=false;if(alive.current){setSyncing(false);refresh();}}
 }
 useEffect(()=>{
  alive.current=true;
  try{store.db();refresh();ready.current=true;setLoading(false);}
  catch(e){setFatal('Could not open local database. '+String(e));setLoading(false);return;}
  void Promise.all([SecureStore.getItemAsync(keySlot),legacy?Promise.resolve(null):SecureStore.getItemAsync(inviteSlot)]).then(([v,invite])=>{if(!alive.current)return;keyRef.current=v||'';inviteRef.current=invite||'';credentialsReady.current=true;setHasKey(!!v);void syncNow();void discoverProfiles();}).catch(()=>{if(alive.current)setSyncStatus('Secure storage unavailable; offline records still work.');});
  const unsubscribe=NetInfo.addEventListener(s=>{const online=s.isConnected===true&&s.isInternetReachable!==false;connectionRef.current=online;if(alive.current)setConnected(online);if(online){void syncNow();void discoverProfiles();}else if(alive.current)setSyncStatus('Offline · saved on device');});
  const active=AppState.addEventListener('change',s=>{if(s==='active'){void syncNow();void discoverProfiles();}});
  const interval=setInterval(()=>{if(AppState.currentState==='active'){void syncNow();void discoverProfiles();}},45000);
  return()=>{alive.current=false;ready.current=false;unsubscribe();active.remove();clearInterval(interval);if(timer.current)clearTimeout(timer.current);};
 },[]);
 const day=snapshot.days[selected]??blank(),daily=sums(day.items),opening=openingAt(snapshot.days,selected);
 const currentBatch=batchContext(day,editing),activeItems=currentBatch.items,activeSums=sums(activeItems);
 const editingBatch=currentBatch.editing;
 const today=dateKey(new Date());
 const bounds=period==='custom'?(customRange??reportRange(snapshot.days,today,'day')):reportRange(snapshot.days,today,period);
 const report=aggregateRange(snapshot.days,bounds.start,bounds.end);
 function chooseReportPeriod(next:ReportPeriod){
  Keyboard.dismiss();setRangeError('');
  if(next==='custom'){
   const range=customRange??bounds;
   setCustomRange(range);setRangeFrom(range.start);setRangeTo(range.end);
  }
  setPeriod(next);
 }
 function applyReportRange(){
  try{setCustomRange(validateRange(rangeFrom.trim(),rangeTo.trim()));setRangeError('');Keyboard.dismiss();}
  catch(e){setRangeError(e instanceof Error?e.message:'Invalid date range.');}
 }
 const pendingCount=snapshot.records.filter(r=>r.dirty).length,conflictCount=snapshot.records.filter(r=>r.conflict).length;
 const selectedRow=snapshot.records.find(r=>r.date===selected);
 const syncLabel=syncing?'Syncing':!connected?'Offline':!hasKey?'Local':conflictCount?'Review':pendingCount?'Pending':syncStatus==='Synced'?'Synced':(syncStatus==='Connecting…'||syncStatus==='Stored on this device')?'Connecting':'Sync issue';
 const syncColor=syncLabel==='Synced'?C.green:syncLabel==='Review'||syncLabel==='Sync issue'?C.gold:C.muted;
 const hasDraft=!!(name.trim()||amount.trim());
 useEffect(()=>{scrollRef.current?.scrollTo({y:0,animated:false});},[tab]);
 useEffect(()=>{const a=Keyboard.addListener('keyboardDidShow',()=>setKeyboardVisible(true));const b=Keyboard.addListener('keyboardDidHide',()=>setKeyboardVisible(false));return()=>{a.remove();b.remove();};},[]);
 function switchTab(next:Tab){Keyboard.dismiss();setTab(next);if(next==='settings')void discoverProfiles();}
 const clearEntry=()=>{setName('');setAmount('');};
 function requireEmptyInput(){
  if(!name.trim()&&!amount.trim())return true;
  Alert.alert('Unadded item','Add the current item or clear the input before changing batches or dates.');
  return false;
 }
 function update(fn:(d:Day)=>Day){
  try{if(resetLock.current||store.pendingReset()||store.pendingDeletion())throw Error('Reset or deletion in progress. Reconnect before making changes.');const current=store.read(store.row(selected));const next=fn(clone(current));validateDay(next);store.edit(selected,next);refresh();setNotice('');setMessage('Saved on device');queueSync();return true;}
  catch(e){setNotice(e instanceof Error?e.message:String(e));return false;}
 }
 function selectDate(date:string){
  if(!validDate(date))return false;
  if(date===selected)return true;
  if(!requireEmptyInput())return false;
  setSelected(date);setOpeningExpanded(false);setEditing(null);clearEntry();setNotice('');setMessage('');
  return true;
 }
 function navigate(date:string){if(!selectDate(date))return false;setTab('ledger');return true;}
 function add(){
  try{
   const entry=makeEntry(name,amount,kind);const currentEditing=editingBatch;
   if(update(d=>{if(currentEditing!==null){const existing=d.items.find(x=>x.batch===currentEditing);if(!existing)throw Error('This batch no longer exists. Please return to the current batch.');entry.batch=currentEditing;entry.savedAt=existing.savedAt||new Date().toISOString();}d.items.push(entry);return d;})){clearEntry();nameRef.current?.focus();}
  }catch(e){setNotice(e instanceof Error?e.message:String(e));}
 }
 function saveBatch(){
  if(!requireEmptyInput())return;
  if(editingBatch!==null){
   // Edits/Add/Remove have already been saved to SQLite. Leaving the
   // editor must not re-save, re-number or submit the current batch.
   setEditing(null);setNotice('');setMessage('Batch changes saved');Keyboard.dismiss();setTab('logbook');return;
  }
  if(!activeItems.length){setNotice('Add at least one transaction first.');return;}
  let batch=nextBatch(day);
  if(update(d=>{batch=nextBatch(d);return finishBatch(d,null);})){setExpanded(old=>old.filter(n=>n!==batchKey(selected,batch)));setNotice('');setMessage('Batch saved · next batch ready');scrollRef.current?.scrollTo({y:0,animated:true});}
 }
 function openCurrentBatch(date:string){
  if(!requireEmptyInput()||!selectDate(date))return;
  setEditing(null);setNotice('');setMessage('');setTab('ledger');
 }
 function startEditingBatch(date:string,batch:number){
  if(!requireEmptyInput())return;
  if(!batches(store.read(store.row(date))).includes(batch)){Alert.alert('Batch unavailable','This saved batch no longer exists.');return;}
  if(!selectDate(date))return;
  setEditing(batch);setNotice('');setMessage('');setTab('ledger');scrollRef.current?.scrollTo({y:0,animated:true});
 }
 function remove(item:Entry){
  Alert.alert('Remove transaction?',item.name+' · '+money(item.cents),[{text:'Cancel',style:'cancel'},{text:'Remove',style:'destructive',onPress:()=>{update(d=>{d.items=d.items.filter(x=>x.id!==item.id);return d;});}}]);
 }
 function editItem(item:Entry){setEditId(item.id);setEditName(item.name);setDialogValue(String(item.cents/100));setEditKind(item.type);setDialog('edit');}
 function openDialog(mode:Dialog){
  setSecret('');
  setDialogValue(mode==='opening'?String(opening/100):mode==='date'?selected:'');setDialog(mode);
 }
 async function submitDialog(){
  try{
   if(dialog==='key'){
    if(syncLock.current)throw Error('Wait until the current sync finishes.');
    const v=dialogValue.trim();if(!v)throw Error('Enter your existing pairing key.');
    syncLock.current=true;setSyncing(true);
    try{
     const result=await api(legacy?1:2,'pinStatus',{key:v});
     if(!legacy){checkCloudLink(profile.id,result.profile?.id);verifyCloud(result);}
     setPinMeta(profile.id,parsePinMeta(result));await SecureStore.setItemAsync(keySlot,v);
     keyRef.current=v;credentialsReady.current=true;setHasKey(true);setDialogValue('');setDialog(null);setSyncStatus('Connecting…');
    }finally{syncLock.current=false;setSyncing(false);}
    if(pinMeta(profile.id).pinRequired){onLockProfile();return;}
    void syncNow();void discoverProfiles();return;
   }
   if(dialog==='invite'){
    if(legacy||cloudLink(profile.id)||hasKey||awaitingPair(profile.id))throw Error('Setup codes are for new profiles only.');
    if(syncLock.current)throw Error('Wait until the current sync finishes.');
    const v=dialogValue.trim();if(!/^rki_[a-f0-9]{64}$/.test(v))throw Error('Enter the setup code from Hashim’s sync settings.');
    syncLock.current=true;
    try{await SecureStore.setItemAsync(inviteSlot,v);inviteRef.current=v;credentialsReady.current=true;setDialogValue('');setDialog(null);}
    finally{syncLock.current=false;}
    void syncNow();return;
   }
   if(dialog==='date'){if(!validDate(dialogValue.trim()))throw Error('Use YYYY-MM-DD.');const date=dialogValue.trim();if(!navigate(date))return;setDialog(null);return;}
   if(dialog==='opening'){const n=parseAmount(dialogValue,true,true);if(update(d=>({...d,opening:n})))setDialog(null);return;}
   if(dialog==='edit'){const entry=makeEntry(editName,dialogValue,editKind);if(update(d=>{const i=d.items.findIndex(x=>x.id===editId);if(i<0)throw Error('Transaction no longer exists.');d.items[i]={...d.items[i],name:entry.name,cents:entry.cents,type:entry.type};return d;}))setDialog(null);return;}
  }catch(e){Alert.alert('Please check',e instanceof ApiError?syncMessage(e):e instanceof Error?e.message:String(e));}
 }
 async function issueInvite(){
  if(!legacy||!keyRef.current||syncLock.current)return;
  syncLock.current=true;setSyncing(true);
  try{const r=await api(2,'invite',{ownerKey:keyRef.current});if(!/^rki_[a-f0-9]{64}$/.test(r.invite))throw new ApiError('INVALID_CLOUD_DATA');setSecret(r.invite);}
  catch(e){Alert.alert('Setup code unavailable',syncMessage(e));}
  finally{syncLock.current=false;setSyncing(false);}
 }
 function conflictReview(r:Stored){
  if(syncLock.current){Alert.alert('Sync in progress','Wait for sync to complete before resolving.');return;}
  const remote=(JSON.parse(r.conflict!) as Conflict).remote;const local=store.read(r);
  const summary=(p:Day|null)=>{if(!p)return 'No record';const s=sums(p.items);return p.items.length+' items · '+money(s.expense)+' out · '+money(s.income)+' in';};
  Alert.alert('Review conflicting versions',displayDate(r.date)+'\n\nThis device: '+summary(local)+'\n\nGoogle Sheet: '+summary(remote)+'\n\nChoose which whole day to keep. Both versions are backed up locally.',[{text:'Cancel',style:'cancel'},{text:'Use Sheet',onPress:()=>{if(syncLock.current)return;store.resolveConflict(r.date,false);refresh();queueSync();}},{text:'Keep this device',onPress:()=>{if(syncLock.current)return;store.resolveConflict(r.date,true);refresh();queueSync();}}]);
 }
 function openProfiles(){
  Keyboard.dismiss();setBackupList(null);setProfileName('');setProfileMode('create');setProfileError('');setProfileDialog(true);void discoverProfiles();
 }
 function closeProfiles(){Keyboard.dismiss();setProfileDialog(false);setProfileName('');setProfileError('');}
 function profileChange(action:()=>void){
  const proceed=()=>{
   if(syncLock.current||discoveryLock.current){Alert.alert('Sync in progress','Wait a moment, then switch profiles.');return;}
   try{action();closeProfiles();}catch(e){setProfileError(e instanceof Error?e.message:String(e));}
  };
  if(name.trim()||amount.trim())Alert.alert('Unadded transaction','Add the current item first, or discard the unfinished input before switching profiles. Saved transactions are kept.',[{text:'Cancel',style:'cancel'},{text:'Discard draft & switch',style:'destructive',onPress:proceed}]);
  else proceed();
 }
 function submitProfile(mode:'new'|'pair'='new'){
  if(!profileName.trim())return;
  if(profileMode==='rename'){
   try{onRenameProfile(profileName);setProfileMode('create');setProfileName('');setProfileError('');Keyboard.dismiss();}
   catch(e){setProfileError(e instanceof Error?e.message:String(e));}
   return;
  }
  profileChange(()=>onCreateProfile(profileName,mode));
 }
 function profileControls(){
  return <>
      <View style={S.profileModalHeading}><Text style={[S.hint,{flex:1}]}>{discovering?'Finding cloud profiles…':discoveryStatus||'Profiles on this device'}</Text><Btn small label="Refresh" disabled={discovering} onPress={()=>void discoverProfiles()}/></View>
      {profiles.map(p=><Pressable key={p.id} accessibilityRole="button" accessibilityLabel={'Select '+p.name} accessibilityState={{selected:p.id===profile.id}} disabled={p.id===profile.id} onPress={()=>profileChange(()=>onSelectProfile(p.id))} style={[S.profileOption,p.id===profile.id&&S.profileOptionActive]}>
       <View style={[S.profileAvatar,{backgroundColor:isPrimaryProfile(p.id)?C.navy:'#08765b'}]}><Text style={S.profileInitial}>{Array.from(p.name)[0]?.toLocaleUpperCase()||'?'}</Text></View>
       <View style={{flex:1}}><Text style={S.bold}>{p.name}</Text><Text style={S.hint}>{pinMeta(p.id).pinRequired?'PIN required · ':''}{isPrimaryProfile(p.id)?'Existing Google Sheet ledger':cloudLink(p.id)?'Separate Google Sheet ledger':'Separate local ledger'}</Text></View>
       <Text style={[S.profileIndicator,p.id===profile.id&&{color:C.green}]}>{p.id===profile.id?'✓':'›'}</Text>
      </Pressable>)}
      <View style={S.profileForm}>
       <View style={S.profileModalHeading}><Text style={[S.bold,{flex:1}]}>{profileMode==='rename'?'Rename current profile':'Create a new profile'}</Text><Pressable accessibilityRole="button" onPress={()=>{setProfileMode(profileMode==='rename'?'create':'rename');setProfileName(profileMode==='rename'?'':profile.name);setProfileError('');}}><Text style={S.profileLink}>{profileMode==='rename'?'Cancel rename':'Rename current'}</Text></Pressable></View>
       <TextInput accessibilityLabel={profileMode==='rename'?'New profile name':'Profile name'} placeholder="Enter name" autoCapitalize="words" autoCorrect={false} maxLength={40} value={profileName} onChangeText={v=>{setProfileName(v);setProfileError('');}} style={[S.input,S.settingsInput]} returnKeyType="done" onSubmitEditing={()=>submitProfile()}/>
       {profileError!==''&&<Text accessibilityRole="alert" style={S.error}>{profileError}</Text>}
       <View style={S.segment}><Btn small label={profileMode==='rename'?'Save name':'+ Create profile'} tone="primary" style={[S.settingButton,{flex:1}]} disabled={!profileName.trim()} onPress={()=>submitProfile()}/>
       {profileMode==='create'&&<Btn small label="Connect existing" style={[S.settingButton,{flex:1}]} disabled={!profileName.trim()} onPress={()=>submitProfile('pair')}/>}</View><Text style={S.hint}>{profileMode==='rename'?'Renaming keeps the same ledger.':'Cloud profiles appear automatically on devices connected to Hashim. Select one and enter its pairing key once. New profiles work offline.'}</Text>
      </View>
  </>;
 }
 function dataControls(){
  return <>
      <View style={{gap:7}}>
       <Btn small style={S.settingButton} label={resetting?'Backing up / resetting…':store.pendingReset()?'Retry pending reset':'Back up & clear all transactions'} tone="quiet" disabled={syncing||resetting||deleting||!!store.pendingDeletion()} onPress={confirmReset}/>
       <Text style={S.hint}>A verified local backup is required. Other profiles are not affected.</Text>
       {!legacy&&<Btn small style={S.settingButton} tone="danger" label={deleting?'Backing up / deleting…':store.pendingDeletion()?'Retry profile deletion':'Back up CSV & delete profile'} disabled={syncing||deleting||!!store.pendingReset()} onPress={confirmDeleteProfile}/>}
       {legacy&&<Text style={S.hint}>Hashim is the owner profile and cannot be deleted.</Text>}
       <Btn small label={backupList===null?'View local backups':'Hide local backups'} onPress={()=>backupList===null?showBackups():setBackupList(null)}/>
       {backupList!==null&&(backupList.length===0?<Text style={S.hint}>No local backups yet.</Text>:backupList.map(b=><View key={b.id} style={S.profileOption}><View style={{flex:1}}><Text style={S.bold}>{new Date(b.createdAt).toLocaleString()}</Text><Text style={S.hint}>{b.transactions} local transactions · {b.reason==='remote-reset'?'Cloud reset':b.reason==='profile-delete'||b.reason==='remote-delete'?'Profile deletion':'Manual reset'}</Text></View><Btn small label="Export" onPress={()=>void exportBackup(b.id)}/></View>))}
      </View>
  </>;
 }
 function profileModal(){
  return <Modal visible={profileDialog} transparent animationType="fade" onRequestClose={closeProfiles}>
   <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={S.modalBackdrop}>
    <View style={[S.modalCard,S.profileModalCard]}>
     <View style={S.profileModalHeading}><Text style={S.sectionTitle}>Profiles</Text><Btn small label="Close" onPress={closeProfiles}/></View>
     <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={S.profileContent}>{profileControls()}</ScrollView>
    </View>
   </KeyboardAvoidingView>
  </Modal>;
 }
 function transaction(item:Entry,editable:boolean){return <View key={item.id} style={[S.itemRow,{borderLeftColor:item.type==='income'?'#9acfb8':'#e7adb4'}]}><Pressable accessibilityRole={editable?'button':undefined} accessibilityLabel={editable?'Edit '+item.name:undefined} disabled={!editable} onPress={()=>editItem(item)} style={S.itemName}><Text style={S.itemText}>{item.name}</Text></Pressable><Text style={[S.itemAmount,{color:item.type==='income'?C.green:C.red}]}>{item.type==='income'?'+ ':'− '}{money(item.cents)}</Text>{editable&&<Pressable accessibilityLabel={'Remove '+item.name} onPress={()=>remove(item)} style={S.remove}><Text style={{fontSize:22,color:C.red}}>×</Text></Pressable>}</View>;}
 if(loading)return <SafeAreaView style={S.loading}><ActivityIndicator size="large" color={C.green}/><Text style={S.muted}>Opening offline ledger…</Text></SafeAreaView>;
 if(fatal)return <SafeAreaView style={S.loading}><Text style={S.title}>Database unavailable</Text><Text style={S.muted}>{fatal}</Text><Btn label="Switch profile" onPress={openProfiles}/>{profileModal()}</SafeAreaView>;
 return <SafeAreaView style={S.safe}><StatusBar barStyle="dark-content"/><KeyboardAvoidingView style={{flex:1}} behavior={Platform.OS==='ios'?'padding':undefined}><ScrollView ref={scrollRef} contentContainerStyle={S.scroll} keyboardShouldPersistTaps="handled">
 <View style={S.header}><View style={S.brand}><Image accessibilityLabel="Rozana Kharcha icon" source={{uri:import.meta.env.BASE_URL+'icon.png'}} style={{width:43,height:43,borderRadius:10}}/><View style={{flex:1}}><Text style={[S.title,{fontSize:21}]} numberOfLines={1}>Rozana Kharcha</Text><Text style={S.muted}>{tab==='ledger'?'Daily ledger':tab==='logbook'?'Expense logbook':tab==='totals'?'Expense totals':'Settings'}</Text></View></View><View style={S.headerStatus}><Text style={S.profileButtonLabel} numberOfLines={1}>{profile.name}</Text><Text accessibilityLiveRegion="polite" style={[S.syncText,{color:syncColor}]}>{syncLabel}</Text></View></View>
 {conflictCount>0&&<View style={S.warning}><Text style={S.warningText}>{conflictCount} day(s) changed on another device. Open Logbook to review without overwriting either version.</Text>{selectedRow?.conflict&&<Btn small label="Review conflict" onPress={()=>conflictReview(selectedRow)}/>}</View>}
 {tab==='logbook'&&<View style={S.card}><View style={S.logbookPad}>
  <Text style={S.sectionTitle}>Expense logbook</Text>
  {!Object.keys(snapshot.days).length&&<Text style={S.muted}>No recorded days yet.</Text>}
  {Object.keys(snapshot.days).sort().reverse().map(d=>{
   const p=snapshot.days[d],total=sums(p.items),r=snapshot.records.find(x=>x.date===d),groups=savedBatchDetails(p),draftCount=batchContext(p,null).items.length,dayOpen=expandedDays.includes(d);
   return <View key={d} style={S.logDay}>
    <Pressable accessibilityRole="button" accessibilityLabel={displayDate(d)+', total kharcha '+money(total.expense)} accessibilityState={{expanded:dayOpen}} onPress={()=>{setExpandedDays(old=>old.includes(d)?old.filter(date=>date!==d):[...old,d]);if(dayOpen)setExpanded(old=>old.filter(key=>!key.startsWith(d+':')));}} style={({pressed})=>[S.logDayHeader,pressed&&{backgroundColor:'#e6eef4'}]}>
     <Text style={S.logChevron}>{dayOpen?'▾':'▸'}</Text><Text style={[S.bold,{flex:1}]}>{displayDate(d)}</Text><Text style={[S.bold,{color:C.red,textAlign:'right',flexShrink:1}]}>{money(total.expense)}</Text>
    </Pressable>
    {dayOpen&&<View style={S.logDayDetails}>
     <View style={{flexDirection:'row',alignItems:'center',gap:6}}><Text style={[S.hint,{flex:1}]}>{groups.length} saved {groups.length===1?'batch':'batches'} · {p.items.length} transactions{r?.dirty?' · pending sync':''}</Text>{total.income>0&&<Text style={[S.hint,{color:C.green}]}>Aamdani {money(total.income)}</Text>}</View>
     {r?.conflict&&<Btn small label="Review conflict" onPress={()=>conflictReview(r)}/>}
    {groups.map(group=>{
     const key=batchKey(d,group.number),show=expanded.includes(key);
     return <View key={key} style={S.batch}>
      <Pressable accessibilityRole="button" accessibilityLabel={displayDate(d)+' batch '+group.number} accessibilityState={{expanded:show}} onPress={()=>setExpanded(old=>old.includes(key)?old.filter(x=>x!==key):[...old,key])} style={S.batchTop}>
       <View style={{flex:1}}><Text style={S.bold}>{show?'▾':'▸'} Batch {group.number} · {group.items.length} {group.items.length===1?'transaction':'transactions'}</Text><Text style={S.hint}>{group.savedAt?new Date(group.savedAt).toLocaleTimeString('en-PK',{hour:'numeric',minute:'2-digit'}):'Previously saved'}</Text></View>
       <View style={{alignItems:'flex-end'}}><Text style={[S.bold,{color:C.red}]}>{money(group.expense)}</Text>{group.income>0&&<Text style={[S.hint,{color:C.green}]}>+ {money(group.income)}</Text>}</View>
      </Pressable>
      {show&&<View style={{gap:8}}><View style={S.transactionList}>{group.items.map(x=>transaction(x,false))}</View><Btn small label="Edit batch" onPress={()=>startEditingBatch(d,group.number)}/></View>}
     </View>;
    })}
    <Btn small tone="quiet" label={draftCount?'Open ledger · '+draftCount+' current item(s)':'Open ledger'} onPress={()=>openCurrentBatch(d)}/>
    </View>}
   </View>;
  })}
 </View></View>}
 {tab==='ledger'&&<>
 <View style={S.card}>
  <View style={S.dayBar}>
   <Btn small label="‹" style={S.dateArrow} onPress={()=>navigate(stepDate(selected,-1))}/>
   <Pressable accessibilityRole="button" accessibilityLabel={'Select date, '+displayDate(selected)} onPress={()=>openDialog('date')} style={S.dateButton}><Text style={S.dateText}>{displayDate(selected)}</Text><Text style={S.hint}>▦</Text></Pressable>
   <Btn small label="›" style={S.dateArrow} onPress={()=>navigate(stepDate(selected,1))}/>
  </View>
  <View style={S.opening}>
   <Pressable accessibilityRole="button" accessibilityLabel="Opening balance" accessibilityState={{expanded:openingExpanded}} onPress={()=>setOpeningExpanded(v=>!v)} style={S.openingToggle}><Text style={[S.openingLabel,{flex:1}]}>{openingExpanded?'▾':'▸'} Opening balance</Text><Text style={[S.bold,{flexShrink:1,textAlign:'right'}]}>{money(opening)}</Text></Pressable>
   {openingExpanded&&<View style={S.openingActions}><Text style={[S.hint,{flex:1}]}>{day.opening===null?'Previous closing balance':'Manual opening balance'}</Text><Btn small label="Edit" onPress={()=>openDialog('opening')}/><Btn small label="Auto" disabled={day.opening===null} onPress={()=>update(d=>({...d,opening:null}))}/></View>}
  </View>
  <View style={S.ledgerPad}>
   <View style={S.batchLabel}>
    <View style={S.batchTitleWrap}><Text style={S.batchTitle}>{'Batch '+currentBatch.number}</Text>{editingBatch!==null&&<Text style={S.editingTag}>Editing</Text>}</View>
    <View style={S.kindTabs} accessibilityRole="radiogroup">
     {([{id:'expense',label:'Kharcha −'},{id:'income',label:'Aamdani +'}] as const).map(option=>{
      const active=kind===option.id,color=option.id==='expense'?C.red:C.green;
      return <Pressable key={option.id} accessibilityRole="radio" accessibilityState={{checked:active}} accessibilityLabel={option.label} onPress={()=>setKind(option.id)} style={({pressed})=>[S.kindButton,active&&{backgroundColor:color,borderBottomColor:option.id==='expense'?'#8d2632':'#04533f'},pressed&&{opacity:0.8}]}><Text style={[S.kindText,{color:active?'#fff':color}]}>{option.label}</Text></Pressable>;
     })}
    </View>
   </View>
   <View style={S.entryRow}>
    <View style={[S.entryField,{flex:1}]}><TextInput ref={nameRef} accessibilityLabel="Item detail" placeholder="Item / Detail" placeholderTextColor="#617b8e" value={name} maxLength={160} onChangeText={setName} style={[S.entryInput,{flex:1}]}/></View>
    <View style={[S.entryField,S.amountField]}><Text style={S.currencyPrefix}>Rs.</Text><TextInput accessibilityLabel="Amount in rupees" placeholder="0" placeholderTextColor="#617b8e" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" style={[S.entryInput,{flex:1,textAlign:'right',paddingHorizontal:5}]}/></View>
   </View>
   <View style={S.entryActions}><Btn small label="+ Add" tone="nav" onPress={add} style={S.addButton}/>{hasDraft&&<Btn small label="Clear input" tone="quiet" onPress={()=>{clearEntry();setNotice('');}} style={S.clearEntryButton}/>}</View>
   {notice!==''&&<Text accessibilityRole="alert" style={S.error}>{notice}</Text>}
   {activeItems.length===0?<Text style={S.empty}>No entries yet.</Text>:<View style={S.transactionList}>{activeItems.map(x=>transaction(x,true))}</View>}
   <Text style={S.hint}>Batch: {money(activeSums.expense)} kharcha · {money(activeSums.income)} aamdani</Text>
  </View>
  <View style={[S.summary,S.ledgerSummary]}>
   <Btn small tone="primary" label={editingBatch===null?'Total & Save Batch':'Done editing'} style={S.saveBatchButton} disabled={editingBatch===null&&activeItems.length===0} onPress={saveBatch}/>
   <Text style={S.summaryCaption}>{message||day.items.length+' transactions this day'}</Text>
   <View style={S.dailyStrip}>
    <View style={[S.dailyMetric,S.dailyIncome]}><Text style={S.dailyLabel}>Daily aamdani</Text><Text style={[S.dailyValue,{color:'#a8f4d2'}]}>{money(daily.income)}</Text></View>
    <View style={[S.dailyMetric,S.dailyExpense]}><Text style={S.dailyLabel}>Daily kharcha</Text><Text style={[S.dailyValue,{color:'#ffc2c8'}]}>{money(daily.expense)}</Text></View>
   </View>
   <View style={S.balanceRow}><Text style={[S.summaryLabel,{fontSize:11}]}>Net change</Text><Text style={[S.netChange,{color:daily.income>daily.expense?'#94f0c8':daily.income<daily.expense?'#ffb8bc':'#d4e4f1'}]}>{daily.income>daily.expense?'+ ':daily.income<daily.expense?'− ':''}{money(Math.abs(daily.income-daily.expense))}</Text></View>
   <View style={[S.balanceRow,S.closingRow]}><Text style={S.summaryLabel}>Closing balance</Text><Text style={[S.balance,S.compactBalance]}>{money(opening+daily.income-daily.expense)}</Text></View>
  </View>
 </View>
 </>}
 {tab==='totals'&&<View style={S.card}>
  <View style={S.totalsPad}>
   <View style={S.reportFilters} accessibilityRole="radiogroup">{([{id:'day',label:'Today'},{id:'week',label:'Week'},{id:'month',label:'Month'},{id:'all',label:'All time'}] as const).map(p=><Pressable key={p.id} accessibilityRole="radio" accessibilityState={{checked:period===p.id}} accessibilityLabel={p.label} onPress={()=>chooseReportPeriod(p.id)} style={[S.reportFilter,period===p.id&&S.reportFilterActive]}><Text style={[S.reportFilterText,period===p.id&&S.reportFilterTextActive]}>{p.label}</Text></Pressable>)}</View>
   <View style={S.reportRangeRow}><Text style={[S.reportDateLabel,{flex:1,textAlign:'left'}]}>{displayDate(report.start)}{report.start!==report.end?' – '+displayDate(report.end):''}</Text><Btn small tone={period==='custom'?'primary':'quiet'} label="Custom range" onPress={()=>chooseReportPeriod('custom')} style={S.compactFilterButton}/></View>
   {period==='custom'&&<View style={S.rangePanel}>
    <View style={S.segment}>
     <View style={[S.entryField,{flex:1}]}><Text style={S.rangePrefix}>From</Text><TextInput accessibilityLabel="From date" autoCapitalize="none" autoCorrect={false} placeholder="YYYY-MM-DD" value={rangeFrom} onChangeText={v=>{setRangeFrom(v);setRangeError('');}} maxLength={10} style={S.rangeInput}/></View>
     <View style={[S.entryField,{flex:1}]}><Text style={S.rangePrefix}>To</Text><TextInput accessibilityLabel="To date" autoCapitalize="none" autoCorrect={false} placeholder="YYYY-MM-DD" value={rangeTo} onChangeText={v=>{setRangeTo(v);setRangeError('');}} maxLength={10} style={S.rangeInput}/></View>
    </View>
    {!!rangeError&&<Text accessibilityRole="alert" style={S.error}>{rangeError}</Text>}
    <Btn small label="Apply range" tone="primary" onPress={applyReportRange} style={S.compactFilterButton}/>
   </View>}
  </View>
  <View style={[S.summary,S.ledgerSummary]}>
   <View style={S.balanceRow}><Text style={S.summaryLabel}>Opening balance</Text><Text style={S.netChangeLight}>{money(report.opening)}</Text></View>
   <View style={S.dailyStrip}>
    <View style={[S.dailyMetric,S.dailyIncome]}><Text style={S.dailyLabel}>Aamdani</Text><Text style={[S.dailyValue,{color:'#a8f4d2'}]}>{money(report.income)}</Text></View>
    <View style={[S.dailyMetric,S.dailyExpense]}><Text style={S.dailyLabel}>Kharcha</Text><Text style={[S.dailyValue,{color:'#ffc2c8'}]}>{money(report.expense)}</Text></View>
   </View>
   <View style={S.balanceRow}><Text style={S.summaryLabel}>Net change</Text><Text style={[S.netChange,{color:report.net>0?'#94f0c8':report.net<0?'#ffb8bc':'#d4e4f1'}]}>{money(report.net)}</Text></View>
   {report.adjustments!==0&&<View style={S.balanceRow}><Text style={[S.summaryLabel,{flex:1}]}>Opening balance adjustments</Text><Text style={S.netChangeLight}>{money(report.adjustments)}</Text></View>}
   <View style={[S.balanceRow,S.closingRow]}><Text style={S.summaryLabel}>Closing balance</Text><Text style={[S.balance,S.compactBalance]}>{money(report.closing)}</Text></View>
   <TrendChart key={report.start+':'+report.end} days={snapshot.days} start={report.start} end={report.end}/>
  </View>
 </View>}
 {tab==='settings'&&<View style={S.card}>
  <View style={[S.summary,S.settingsSync]}>
   <View style={S.settingsSyncHeading}><Text style={S.settingsSyncTitle}>Google Sheets sync</Text><View style={S.syncPill}><Text style={[S.syncPillText,{color:syncLabel==='Synced'?'#a8f4d2':syncLabel==='Review'||syncLabel==='Sync issue'?'#ffd68a':'#e3edf4'}]}>{syncLabel}</Text></View></View>
   {!syncing&&syncStatus!==syncLabel&&<Text style={S.trendHint}>{syncStatus}</Text>}
   {pendingCount>0&&<Text style={S.trendHint}>{pendingCount} day(s) pending sync</Text>}
   <Btn small label="Configure Google Sheets URL" style={S.settingButton} onPress={async()=>{const existing=localStorage.getItem(endpointSlot)||"";if(existing&&(await Promise.all(listProfiles().map(p=>SecureStore.getItemAsync(pairingSlot(p.id))))).some(Boolean)){Alert.alert("Sync URL locked","Disconnect all paired profiles before changing the deployment URL.");return;}const v=window.prompt("Google Apps Script deployment URL",existing);if(v===null)return;const url=v.trim();if(!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)){Alert.alert("Invalid URL","Use the Google Apps Script web app /exec URL.");return;}localStorage.setItem(endpointSlot,url);Alert.alert("Sync URL saved","Now connect using your profile pairing key.");}}/><View style={S.segment}><Btn small label={hasKey?'Sync now':'Connect'} tone="primary" style={[S.settingButton,{flex:1}]} disabled={syncing} onPress={()=>hasKey?void syncNow():openDialog('key')}/>{hasKey&&<Btn small label="Manage connection" style={[S.settingButton,{flex:1}]} disabled={syncing} onPress={()=>openDialog('key')}/>}</View>
  </View>
  <View style={S.settingsBody}>
   <SettingSection title="Profiles" detail={profile.name}>{profileControls()}</SettingSection>
   <SettingSection title="Profile PIN" detail={sessionPin?'Enabled':'Off'}>
    <Text style={S.hint}>{sessionPin?'PIN required when selecting this profile.':'No PIN required when selecting this profile.'}</Text>
    <View style={S.segment}><Btn small tone="primary" label={sessionPin?'Change PIN':'Set optional PIN'} style={[S.settingButton,{flex:1}]} disabled={syncing||pinBusy||deleting} onPress={()=>openPinDialog('set')}/>{!!sessionPin&&<Btn small label="Remove PIN" style={[S.settingButton,{flex:1}]} disabled={syncing||pinBusy||deleting} onPress={()=>openPinDialog('remove')}/>}</View>
   </SettingSection>
   <SettingSection title="Data & local backups" detail={store.pendingDeletion()?'Deletion pending':store.pendingReset()?'Reset pending':undefined} initialOpen={!!(store.pendingDeletion()||store.pendingReset())}><Btn small label="Export current ledger CSV" style={S.settingButton} onPress={()=>download("rozana-kharcha-"+profile.name.replace(/[^a-zA-Z0-9-]/g,"-")+"-"+dateKey(new Date())+".csv",deviceCsv(store.state().days),"text/csv;charset=utf-8")}/><Text style={S.hint}>Web preview: keep regular exported backups. Browser storage can be cleared by iOS.</Text>{dataControls()}</SettingSection>
   <SettingSection title="Profile deletion backups" detail={archiveList===null?undefined:String(archiveList.length)}>
    <Btn small style={S.settingButton} label={archiveList===null?'View CSV backups':'Hide CSV backups'} onPress={()=>archiveList===null?showDeletionBackups():setArchiveList(null)}/>
    {archiveList!==null&&(archiveList.length===0?<Text style={S.hint}>No profile deletion backups yet.</Text>:archiveList.map(b=><View key={b.id} style={S.settingsBackup}>
     <Text style={S.bold}>{b.profileName}</Text><Text style={S.hint}>{new Date(b.createdAt).toLocaleString()}</Text>
     <View style={S.segment}>{b.csvFiles?.map(f=><Btn key={f.name} small label={f.kind==='sheet'?'Export Sheet CSV':'Export device CSV'} style={[S.settingButton,{flex:1}]} onPress={()=>void exportDeletionBackup(b,f)}/>)}</View>
    </View>))}
   </SettingSection>
  </View>
 </View>}
 </ScrollView>
 {!keyboardVisible&&<View style={S.tabBar} accessibilityRole="tablist">
 {([{id:'ledger',label:'Ledger',glyph:'≡'},{id:'logbook',label:'Logbook',glyph:'▤'},{id:'totals',label:'Totals',glyph:'∑'},{id:'settings',label:'Settings',glyph:'⚙'}] as const).map(t=><Pressable key={t.id} accessibilityRole="tab" accessibilityState={{selected:tab===t.id}} onPress={()=>switchTab(t.id)} style={({pressed})=>[S.tabButton,tab===t.id&&S.tabActive,pressed&&{opacity:0.7}]}><Text style={[S.tabGlyph,tab===t.id&&S.tabActiveText]}>{t.glyph}</Text><Text style={[S.tabLabel,tab===t.id&&S.tabActiveText]}>{t.label}</Text></Pressable>)}
 </View>}
 </KeyboardAvoidingView>
 <Modal visible={dialog!==null} transparent animationType="fade" onRequestClose={()=>setDialog(null)}><KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={S.modalBackdrop}><View style={S.modalCard}><Text style={S.sectionTitle}>{dialog==='key'?'Google Sheets sync':dialog==='invite'?'New profile setup code':dialog==='date'?'Choose date':dialog==='opening'?'Opening balance':'Edit transaction'}</Text>{dialog==='key'&&<Text style={S.muted}>{legacy?'Use your existing private pairing key once.':'Use this profile’s own pairing key to connect another device.'} You can record and edit expenses offline.</Text>}{dialog==='edit'&&<><TextInput style={S.input} value={editName} maxLength={160} onChangeText={setEditName} placeholder="Item / Detail"/><View style={S.segment}><Btn label="Kharcha −" tone={editKind==='expense'?'danger':'quiet'} onPress={()=>setEditKind('expense')} style={{flex:1}}/><Btn label="Aamdani +" tone={editKind==='income'?'income':'quiet'} onPress={()=>setEditKind('income')} style={{flex:1}}/></View></>}<TextInput autoCapitalize="none" autoCorrect={false} secureTextEntry={dialog==='key'||dialog==='invite'} keyboardType={dialog==='edit'?'decimal-pad':'default'} placeholder={dialog==='key'?'Private pairing key':dialog==='invite'?'One-time setup code':dialog==='date'?'YYYY-MM-DD':'Rs.'} value={dialogValue} onChangeText={setDialogValue} style={S.input}/><View style={S.segment}><Btn label="Cancel" onPress={()=>{setDialog(null);setDialogValue('');setSecret('');}} style={{flex:1}}/><Btn label={dialog==='key'||dialog==='invite'?'Connect':'Save'} disabled={syncing} tone="primary" onPress={()=>void submitDialog()} style={{flex:1}}/></View>{dialog==='key'&&legacy&&hasKey&&<Btn small label="Generate one-time setup code" disabled={syncing} onPress={()=>void issueInvite()}/>}
 {dialog==='key'&&!legacy&&hasKey&&<Btn small label="Show this profile’s pairing key" disabled={syncing} onPress={()=>setSecret(keyRef.current)}/>}
 {dialog==='key'&&!legacy&&!hasKey&&!cloudLink(profile.id)&&!awaitingPair(profile.id)&&<Btn small label="Enter setup code for new profile" disabled={syncing} onPress={()=>openDialog('invite')}/>}
 {dialog==='key'&&secret!==''&&<View><Text style={S.hint}>{legacy?'One-time code, valid for 48 hours. Share only with someone you want to authorize to create a profile.':'Private pairing key. Anyone with this key can read and change this profile. Keep it private.'}</Text><Text selectable style={S.bold}>{secret}</Text><Btn small label="Hide code" onPress={()=>setSecret('')}/></View>}
 {dialog==='key'&&hasKey&&<Btn small label="Disconnect sync (keep records)" disabled={syncing} onPress={()=>Alert.alert('Disconnect sync?','Local records will remain on this phone.',[{text:'Cancel',style:'cancel'},{text:'Disconnect',onPress:()=>{if(syncLock.current||store.pendingReset()||store.pendingDeletion())return;void SecureStore.deleteItemAsync(keySlot).then(()=>{keyRef.current='';setHasKey(false);setSyncStatus('Local mode · sync disconnected');setDialog(null);setSecret('');}).catch(()=>Alert.alert('Could not disconnect'));}}])}/>}</View></KeyboardAvoidingView></Modal>
 <Modal visible={archiveUnlock!==null} transparent animationType="fade" onRequestClose={()=>setArchiveUnlock(null)}><KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={S.modalBackdrop}><View style={S.modalCard}>
  <Text style={S.sectionTitle}>Unlock backup</Text><Text style={S.hint}>{archiveUnlock?.backup.profileName}</Text><TextInput accessibilityLabel="Backup PIN" placeholder="Profile PIN" keyboardType="number-pad" secureTextEntry maxLength={8} value={archivePin} onChangeText={setArchivePin} style={S.input}/>
  {!!archiveError&&<Text style={S.error}>{archiveError}</Text>}<View style={S.segment}><Btn label="Cancel" style={{flex:1}} onPress={()=>setArchiveUnlock(null)}/><Btn label="Export CSV" tone="primary" disabled={!validPin(archivePin)} style={{flex:1}} onPress={()=>void unlockArchive()}/></View>
 </View></KeyboardAvoidingView></Modal>
 <Modal visible={pinDialog!==null} transparent animationType="fade" onRequestClose={()=>{if(!pinBusy)setPinDialog(null);}}>
  <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={S.modalBackdrop}><View style={S.modalCard}>
   <Text style={S.sectionTitle}>{pinDialog==='remove'?'Remove PIN':sessionPin?'Change PIN':'Set profile PIN'}</Text>
   {!!sessionPin&&<TextInput accessibilityLabel="Current PIN" placeholder="Current PIN" keyboardType="number-pad" secureTextEntry maxLength={8} value={oldPin} onChangeText={v=>setOldPin(v.replace(/[^0-9]/g,''))} style={S.input}/>}
   {pinDialog==='set'&&<><TextInput accessibilityLabel="New PIN" placeholder="New PIN (4–8 digits)" keyboardType="number-pad" secureTextEntry maxLength={8} value={newPin} onChangeText={v=>setNewPin(v.replace(/[^0-9]/g,''))} style={S.input}/><TextInput accessibilityLabel="Confirm PIN" placeholder="Confirm PIN" keyboardType="number-pad" secureTextEntry maxLength={8} value={confirmPin} onChangeText={v=>setConfirmPin(v.replace(/[^0-9]/g,''))} style={S.input}/></>}
   <Text style={S.hint}>Synced profiles use the same PIN on every updated device. Exported backup files are not encrypted by the PIN.</Text>
   {!!pinError&&<Text style={S.error}>{pinError}</Text>}
   <View style={S.segment}><Btn label="Cancel" disabled={pinBusy} style={{flex:1}} onPress={()=>setPinDialog(null)}/><Btn label={pinBusy?'Saving…':pinDialog==='remove'?'Remove':'Save'} tone="primary" disabled={pinBusy} style={{flex:1}} onPress={()=>void savePin()}/></View>
  </View></KeyboardAvoidingView>
 </Modal>
 </SafeAreaView>;
}
export default App;
const S=StyleSheet.create({
 safe:{flex:1,backgroundColor:C.bg,paddingTop:Platform.OS==='android'?StatusBar.currentHeight:0},
 scroll:{padding:14,paddingBottom:20,gap:14,maxWidth:720,width:'100%',alignSelf:'center'},
 loading:{flex:1,backgroundColor:C.bg,alignItems:'center',justifyContent:'center',gap:12,padding:18},
 header:{flexDirection:'row',alignItems:'center',gap:8,marginBottom:2},
 brand:{flex:1,flexDirection:'row',alignItems:'center',gap:10},
 logo:{width:40,height:45,backgroundColor:'#0b9273',borderRadius:10,borderBottomWidth:5,borderBottomColor:'#075640',alignItems:'center',justifyContent:'center',shadowColor:'#0a6756',shadowOpacity:0.24,shadowOffset:{width:0,height:3},shadowRadius:7,elevation:4},
 logoGlyph:{color:'white',fontSize:30,fontWeight:'700',lineHeight:32},title:{fontSize:23,fontWeight:'900',color:C.ink,letterSpacing:-0.7},
 muted:{color:C.muted,fontSize:13},hint:{fontSize:12,color:C.muted,lineHeight:17},bold:{fontSize:14,fontWeight:'700',color:C.ink},label:{fontSize:12,fontWeight:'600',color:C.muted,marginBottom:5},
 button:{minHeight:45,paddingHorizontal:12,paddingVertical:9,alignItems:'center',justifyContent:'center',borderWidth:1,borderBottomWidth:3,borderRadius:12,shadowColor:C.ink,shadowOffset:{width:0,height:2},shadowRadius:4,shadowOpacity:0.09,elevation:2},
 smallButton:{minHeight:36,paddingHorizontal:9,paddingVertical:7,borderRadius:10},buttonText:{fontSize:14,fontWeight:'700',textAlign:'center'},disabled:{opacity:0.45},
 syncText:{fontSize:12,fontWeight:'700'},card:{backgroundColor:C.white,borderRadius:21,borderWidth:1,borderColor:'#fff',shadowColor:C.ink,shadowOpacity:0.12,shadowOffset:{width:0,height:7},shadowRadius:15,elevation:4,overflow:'hidden'},cardPad:{padding:14,gap:12},
 dayBar:{flexDirection:'row',alignItems:'center',justifyContent:'center',paddingHorizontal:10,paddingVertical:4,gap:8,backgroundColor:'#f6f9fc',borderBottomWidth:1,borderBottomColor:C.line},
 dateArrow:{width:60,minHeight:38,paddingHorizontal:6,paddingVertical:4},dateButton:{flexDirection:'row',alignItems:'center',justifyContent:'center',minHeight:38,gap:5},dateText:{fontSize:15,fontWeight:'800',color:C.ink},
 opening:{backgroundColor:'#f3f7fa',borderBottomWidth:1,borderBottomColor:C.line},openingToggle:{flexDirection:'row',alignItems:'center',gap:6,paddingHorizontal:12,paddingVertical:5,minHeight:38},openingLabel:{fontSize:13,color:C.ink,fontWeight:'600'},openingActions:{flexDirection:'row',alignItems:'center',gap:7,paddingHorizontal:12,paddingBottom:8},
 
 batch:{backgroundColor:'#f4f8fb',padding:11,borderRadius:12,borderWidth:1,borderColor:C.line,gap:8},batchTop:{flexDirection:'row',alignItems:'center',gap:8},ledgerPad:{paddingHorizontal:12,paddingVertical:9,gap:7},batchLabel:{flexDirection:'row',alignItems:'center',gap:8},batchTitleWrap:{minWidth:60,flexShrink:1},batchTitle:{fontSize:14,fontWeight:'800',color:C.ink},editingTag:{fontSize:11,fontWeight:'700',color:C.gold},kindTabs:{flex:1,minWidth:0,flexDirection:'row',gap:3,padding:3,borderRadius:11,backgroundColor:'#eaf1f5',borderWidth:1,borderColor:C.line},kindButton:{flex:1,minHeight:36,borderRadius:8,borderBottomWidth:2,borderBottomColor:'transparent',paddingHorizontal:3,paddingVertical:4,alignItems:'center',justifyContent:'center'},kindText:{fontSize:13,fontWeight:'800',textAlign:'center'},sectionTitle:{fontSize:17,fontWeight:'800',color:C.ink},
 transactionList:{gap:5},itemRow:{flexDirection:'row',alignItems:'center',gap:7,minHeight:40,backgroundColor:'#f6f9fc',borderWidth:1,borderColor:'#dce7ee',borderBottomWidth:3,borderBottomColor:'#c3d4df',borderLeftWidth:3,borderRadius:10,paddingLeft:10,paddingRight:5,paddingVertical:2,shadowColor:C.ink,shadowOffset:{width:0,height:2},shadowOpacity:0.10,shadowRadius:2,elevation:2},itemName:{flex:1,minHeight:34,justifyContent:'center'},itemText:{color:C.ink,fontSize:13,fontWeight:'600'},itemAmount:{fontWeight:'800',fontSize:14},remove:{paddingHorizontal:8,minHeight:34,justifyContent:'center'},empty:{paddingVertical:4,color:'#667e90',fontSize:12,textAlign:'center'},
 segment:{flexDirection:'row',gap:8},entryRow:{flexDirection:'row',alignItems:'stretch',gap:7},input:{minHeight:45,paddingHorizontal:10,paddingVertical:10,backgroundColor:'#f0f5f9',borderColor:'#d2e0e9',borderWidth:1,borderRadius:11,fontSize:15,color:C.ink},entryField:{minHeight:39,flexDirection:'row',alignItems:'center',backgroundColor:'#f7fafc',borderWidth:1,borderColor:'#c6d8e4',borderTopColor:'#fff',borderBottomWidth:3,borderBottomColor:'#b1c7d6',borderRadius:10,shadowColor:C.ink,shadowOffset:{width:0,height:2},shadowOpacity:0.12,shadowRadius:3,elevation:2},amountField:{width:'36%',minWidth:104,maxWidth:160},currencyPrefix:{fontSize:13,fontWeight:'700',color:C.muted,paddingLeft:9},entryInput:{minWidth:0,minHeight:36,paddingVertical:5,paddingHorizontal:10,fontSize:14,color:C.ink,fontWeight:'600'},entryActions:{flexDirection:'row',gap:6},addButton:{backgroundColor:'#cde2ef',minHeight:34,paddingVertical:5,flex:1},clearEntryButton:{minHeight:34,paddingVertical:5,paddingHorizontal:9},error:{color:C.red,backgroundColor:C.redLight,padding:10,borderRadius:10},
 summary:{backgroundColor:C.navy,padding:12,gap:9},ledgerSummary:{padding:9,gap:5},saveBatchButton:{minHeight:35,paddingVertical:5},dailyStrip:{flexDirection:'row',gap:6},dailyMetric:{flex:1,minWidth:0,paddingVertical:4,paddingHorizontal:8,borderRadius:9,borderWidth:1,borderTopColor:'#527080',borderBottomWidth:3,shadowColor:'#081928',shadowOffset:{width:0,height:2},shadowOpacity:0.35,shadowRadius:3,elevation:3},dailyIncome:{backgroundColor:'#194b48',borderColor:'#307165',borderBottomColor:'#0d3433'},dailyExpense:{backgroundColor:'#493746',borderColor:'#785365',borderBottomColor:'#2e202b'},dailyLabel:{color:'#e3edf4',fontSize:11,fontWeight:'600'},dailyValue:{fontSize:16,fontWeight:'800',fontVariant:['tabular-nums']},closingRow:{backgroundColor:'#102e42',borderTopWidth:1,borderTopColor:'#496175',borderRadius:8,paddingHorizontal:8,paddingVertical:5},compactBalance:{fontSize:19},summaryLabel:{color:'#d4e4f1',fontSize:12,fontWeight:'600'},balanceRow:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},netChange:{fontSize:13,fontWeight:'700',flexShrink:1,textAlign:'right'},balance:{fontSize:24,fontWeight:'900',color:'white',flexShrink:1,textAlign:'right'},summaryCaption:{color:'#c5dbe8',fontSize:12,textAlign:'center'},
 logbookPad:{padding:12,gap:7},logDay:{backgroundColor:'#f5f9fc',borderRadius:11,borderWidth:1,borderColor:'#dae6ee',borderBottomWidth:3,borderBottomColor:'#c4d5e1',shadowColor:C.ink,shadowOffset:{width:0,height:2},shadowRadius:3,shadowOpacity:0.09,elevation:2},logDayHeader:{flexDirection:'row',alignItems:'center',gap:7,paddingHorizontal:10,paddingVertical:8,minHeight:42,borderRadius:10},logChevron:{fontWeight:'800',fontSize:14,color:C.muted,width:14},logDayDetails:{gap:7,padding:8,paddingTop:3},
 totalsPad:{padding:9,gap:6},reportFilters:{flexDirection:'row',gap:3,padding:3,backgroundColor:'#eaf1f5',borderWidth:1,borderColor:C.line,borderRadius:11},reportFilter:{flex:1,minHeight:34,paddingHorizontal:2,paddingVertical:4,alignItems:'center',justifyContent:'center',borderRadius:8,borderBottomWidth:2,borderBottomColor:'transparent'},reportFilterActive:{backgroundColor:C.green,borderBottomColor:'#04533f',shadowColor:'#073e31',shadowOpacity:0.22,shadowRadius:2,shadowOffset:{width:0,height:2},elevation:2},reportFilterText:{fontSize:13,fontWeight:'700',color:C.ink,textAlign:'center'},reportFilterTextActive:{color:'#fff'},reportRangeRow:{flexDirection:'row',alignItems:'center',gap:5},compactFilterButton:{minHeight:32,paddingVertical:4,paddingHorizontal:8},rangePanel:{gap:6,backgroundColor:'#f4f8fb',padding:5,borderRadius:10},rangePrefix:{fontSize:11,fontWeight:'700',color:C.muted,paddingLeft:5},rangeInput:{flex:1,minWidth:0,fontSize:12,minHeight:36,paddingHorizontal:3,paddingVertical:5,color:C.ink},reportDateLabel:{color:C.ink,fontSize:12,fontWeight:'700',textAlign:'center'},netChangeLight:{color:'#e3edf4',fontSize:13,fontWeight:'700',flexShrink:1,textAlign:'right'},
 trendCard:{marginTop:3,padding:8,gap:6,borderRadius:11,borderWidth:1,borderColor:'#456174',borderBottomWidth:3,borderBottomColor:'#0a2334',backgroundColor:'#1a4056',shadowColor:'#081928',shadowOpacity:0.35,shadowRadius:4,shadowOffset:{width:0,height:3},elevation:3},trendHeading:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',gap:5,flexWrap:'wrap'},trendTitle:{color:'#f0f6fa',fontSize:13,fontWeight:'800'},trendHint:{color:'#c5dbe8',fontSize:11,fontWeight:'500'},trendLegend:{flexDirection:'row',gap:8},legendItem:{flexDirection:'row',alignItems:'center',gap:4},legendDot:{width:9,height:9,borderRadius:3,borderBottomWidth:2,borderBottomColor:'#0003'},trendEmpty:{minHeight:75,justifyContent:'center',alignItems:'center'},chartRow:{flexDirection:'row',gap:5},axisLabels:{width:30,height:CHART_HEIGHT,justifyContent:'space-between',alignItems:'flex-end'},axisText:{color:'#c5dbe8',fontSize:10,fontVariant:['tabular-nums']},chartPlot:{flex:1,height:CHART_HEIGHT,flexDirection:'row',alignItems:'stretch',position:'relative'},chartGrid:{position:'absolute',top:0,right:0,bottom:0,left:0,justifyContent:'space-between'},chartGridLine:{height:1,backgroundColor:'#456478'},chartGroup:{flex:1,minWidth:0,borderRadius:4,justifyContent:'flex-end',paddingHorizontal:2},chartGroupActive:{backgroundColor:'#d4e4f126'},chartBarPair:{height:CHART_HEIGHT,flexDirection:'row',justifyContent:'center',alignItems:'flex-end',gap:2},barSlot:{flex:1,maxWidth:22,height:'100%',justifyContent:'flex-end'},chartBar:{width:'100%',borderTopLeftRadius:3,borderTopRightRadius:3,overflow:'hidden',borderRightWidth:2,shadowColor:'#071c2a',shadowOpacity:0.24,shadowOffset:{width:1,height:1},shadowRadius:1},chartIncome:{backgroundColor:'#6cdeb0',borderRightColor:'#339a76'},chartExpense:{backgroundColor:'#f38a96',borderRightColor:'#ab4b60'},barHighlight:{position:'absolute',top:0,left:0,right:0,height:1,backgroundColor:'#ffffff66'},chartDateRow:{flexDirection:'row',marginTop:-2},axisSpace:{width:35},chartDates:{flex:1,flexDirection:'row'},chartDate:{fontSize:10,color:'#c5dbe8',textAlign:'center'},chartSelection:{padding:6,backgroundColor:'#102e42',borderRadius:6,gap:2},
 tabBar:{flexDirection:'row',paddingHorizontal:12,paddingTop:8,paddingBottom:Platform.OS==='android'?10:5,gap:8,backgroundColor:C.white,borderTopWidth:1,borderTopColor:C.line,shadowColor:C.ink,shadowOpacity:0.08,shadowOffset:{width:0,height:-3},shadowRadius:8,elevation:8},
 tabButton:{flex:1,minHeight:54,alignItems:'center',justifyContent:'center',borderRadius:13,gap:2,paddingVertical:4},tabActive:{backgroundColor:C.greenLight},tabGlyph:{fontSize:24,lineHeight:27,fontWeight:'800',color:C.muted},tabLabel:{fontSize:12,fontWeight:'700',color:C.muted},tabActiveText:{color:C.green},
 bottom:{flexDirection:'row',justifyContent:'space-between',paddingHorizontal:4},warning:{backgroundColor:'#fff3dc',borderRadius:12,padding:12,gap:8},warningText:{color:'#7c4c0a',fontSize:13},
 headerStatus:{alignItems:'flex-end',justifyContent:'center',maxWidth:108,minHeight:40,gap:3},settingsSync:{padding:10,gap:7},settingsSyncHeading:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},settingsSyncTitle:{fontSize:15,fontWeight:'800',color:'#eef6fb',flex:1},syncPill:{backgroundColor:'#102e42',borderRadius:8,borderWidth:1,borderColor:'#456174',paddingHorizontal:8,paddingVertical:4},syncPillText:{fontSize:12,fontWeight:'800'},settingsBody:{padding:9,gap:7},settingSection:{backgroundColor:'#f4f8fb',borderRadius:11,borderWidth:1,borderColor:'#d9e5ed',borderBottomWidth:3,borderBottomColor:'#c1d3df',shadowColor:C.ink,shadowOpacity:0.09,shadowOffset:{width:0,height:2},shadowRadius:3,elevation:2},settingSectionHeader:{minHeight:44,paddingHorizontal:10,paddingVertical:8,borderRadius:10,flexDirection:'row',alignItems:'center',gap:7},settingChevron:{fontSize:14,fontWeight:'800',color:C.muted,width:13},settingSectionTitle:{fontSize:14,fontWeight:'800',color:C.ink,flex:1},settingDetail:{fontSize:12,fontWeight:'600',color:C.muted,maxWidth:'40%',flexShrink:1,textAlign:'right'},settingSectionContent:{paddingHorizontal:8,paddingBottom:8,gap:7},settingButton:{minHeight:36,paddingVertical:5,paddingHorizontal:7},settingsInput:{minHeight:39,paddingVertical:6},settingsBackup:{backgroundColor:'#fff',borderWidth:1,borderColor:C.line,borderBottomWidth:2,borderBottomColor:'#c6d7e1',borderRadius:9,padding:7,gap:5},
 profileButtonLabel:{fontSize:13,fontWeight:'800',color:C.ink,flexShrink:1},
 localProfileStatus:{paddingHorizontal:10,paddingVertical:7,backgroundColor:'#dfeee9',borderRadius:10,borderColor:'#cbe0d7',borderWidth:1},
 profileModalCard:{maxHeight:'86%',gap:8},profileModalHeading:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
 profileContent:{gap:7,paddingBottom:3},profileOption:{flexDirection:'row',alignItems:'center',gap:8,backgroundColor:'#fff',borderColor:C.line,borderWidth:1,borderBottomWidth:2,borderBottomColor:'#c4d5e1',borderRadius:10,padding:7,minHeight:46,shadowColor:C.ink,shadowOffset:{width:0,height:1},shadowOpacity:0.07,shadowRadius:2,elevation:1},
 profileOptionActive:{backgroundColor:C.greenLight,borderColor:'#9bd1ba'},profileAvatar:{width:32,height:32,borderRadius:16,alignItems:'center',justifyContent:'center'},profileInitial:{color:'#fff',fontSize:17,fontWeight:'900'},profileIndicator:{fontSize:22,fontWeight:'700',color:C.muted},
 profileForm:{gap:6,borderTopWidth:1,borderTopColor:C.line,marginTop:2,paddingTop:7},profileLink:{color:C.green,fontSize:12,fontWeight:'700',paddingVertical:5},
 modalBackdrop:{flex:1,backgroundColor:'#122b4388',justifyContent:'center',padding:20},modalCard:{backgroundColor:'white',borderRadius:20,padding:20,gap:12,maxWidth:480,width:'100%',alignSelf:'center',shadowColor:'#000',shadowOpacity:0.2,shadowOffset:{width:0,height:8},shadowRadius:15,elevation:8}
});
