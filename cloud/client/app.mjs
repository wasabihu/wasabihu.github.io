import {
  CloudStore,
  DEFAULT_TABS,
  resolveTabs,
  editTabLabels,
  isAllowedBookmarkProtocol,
  isCopyOnlyProtocol,
  editDocument,
  restoreDeletedRecord,
  nextLinkOrder,
  nextCategoryOrder,
  parseQuickAddParams,
  buildBookmarkletHref,
  findExistingLinkByUrl,
  recordLinkClick,
  selectFrequentLinks,
  suggestCategoryIdForUrl,
  buildQuickCategoryChoices,
  filterCategoriesByQuery
} from './store.mjs?v=20261203-opt1';
const $=id=>document.getElementById(id);
const FREQUENT_KEY='wasabi_nav_frequent_v1';
const FREQUENT_COLLAPSED_KEY='wasabi_nav_frequent_collapsed_v1';
const RECENT_CATS_KEY='wasabi_nav_recent_cats_v1';
const store=new CloudStore();
const admin=/^\/admin\/?$/.test(location.pathname);
let allowed=false,active='fragment-1',kind='link',editingExisting=false,dirty=false,tabsDirty=false,loading=false,orderTouched=false,categoryTouched=false,quickAddHandled=false,currentSuggestion=null;
let lastTrigger=null,highlightTarget=null,highlightClearTimer=null;
let toastHideTimer=null,toastLeaveTimer=null,toastDuration=0,toastShownAt=0,toastRemaining=0,currentToastTone='';
let usageMap=loadUsageMap();
let frequentCollapsed=loadFrequentCollapsed();
let recentCategoryIds=loadRecentCategoryIds();
const sorted=list=>[...list].sort((a,b)=>Number(a.seq)-Number(b.seq));
const currentTabs=()=>resolveTabs(store.document);
function loadUsageMap(){
  try{const raw=localStorage.getItem(FREQUENT_KEY);const parsed=raw?JSON.parse(raw):{};return parsed&&typeof parsed==='object'?parsed:{};}
  catch{return {};}
}
function saveUsageMap(next){
  usageMap=next;
  try{localStorage.setItem(FREQUENT_KEY,JSON.stringify(next));}catch{}
}
function loadFrequentCollapsed(){
  try{return localStorage.getItem(FREQUENT_COLLAPSED_KEY)==='1';}catch{return false;}
}
function saveFrequentCollapsed(collapsed){
  frequentCollapsed=collapsed;
  try{localStorage.setItem(FREQUENT_COLLAPSED_KEY,collapsed?'1':'0');}catch{}
}
function loadRecentCategoryIds(){
  try{const raw=localStorage.getItem(RECENT_CATS_KEY);const parsed=raw?JSON.parse(raw):[];return Array.isArray(parsed)?parsed.map(String):[];}
  catch{return [];}
}
function rememberCategory(categoryId){
  if(!categoryId)return;
  recentCategoryIds=[String(categoryId),...recentCategoryIds.filter(id=>id!==String(categoryId))].slice(0,5);
  try{localStorage.setItem(RECENT_CATS_KEY,JSON.stringify(recentCategoryIds));}catch{}
}
function element(tag,content,className){const node=document.createElement(tag);if(content!==undefined)node.textContent=content;if(className)node.className=className;return node;}
function button(text,action,className){const node=element('button',text,className);node.type='button';node.addEventListener('click',action);return node;}
function status(message,error=false){$('status').textContent=message;$('status').classList.toggle('error',error);}
function clearToastTimers(){
  if(toastHideTimer){clearTimeout(toastHideTimer);toastHideTimer=null;}
  if(toastLeaveTimer){clearTimeout(toastLeaveTimer);toastLeaveTimer=null;}
}
function hideToast(immediate=false){
  const toast=$('toast');
  if(!toast || toast.hidden)return;
  clearToastTimers();
  currentToastTone='';
  if(immediate){
    toast.classList.remove('is-leaving');
    toast.hidden=true;
    return;
  }
  toast.classList.add('is-leaving');
  toastLeaveTimer=setTimeout(()=>{
    toast.hidden=true;
    toast.classList.remove('is-leaving');
    toastLeaveTimer=null;
  },150);
}
function scheduleToastDismiss(ms){
  if(toastHideTimer){clearTimeout(toastHideTimer);toastHideTimer=null;}
  if(!ms || ms<=0)return;
  toastRemaining=ms;
  toastShownAt=Date.now();
  toastHideTimer=setTimeout(()=>hideToast(),ms);
}
function showToast({tone='success',icon='✓',text='',duration=3200,actions=[]}){
  const toast=$('toast');
  if(!toast)return;
  clearToastTimers();
  currentToastTone=tone;
  toastDuration=duration;
  toastRemaining=duration;
  toast.dataset.tone=tone;
  $('toast-icon').textContent=icon;
  $('toast-text').textContent=text;
  const actionBox=$('toast-actions');
  actionBox.replaceChildren();
  for(const act of actions){
    if(act.href){
      const link=element('a',act.label,act.primary?'toast-btn is-primary':'toast-btn');
      link.href=act.href;
      link.target='_blank';
      link.rel='noopener';
      actionBox.append(link);
    }else{
      const btn=button(act.label,act.onClick,act.primary?'toast-btn is-primary':'toast-btn');
      actionBox.append(btn);
    }
  }
  toast.classList.remove('is-leaving');
  toast.hidden=false;
  scheduleToastDismiss(duration);
}
function syncUI(state){
  const indicator=$('sync-indicator');
  const actions=$('sync-actions');
  if(!indicator || !actions)return;
  if(!allowed){indicator.hidden=true;actions.hidden=true;return;}
  indicator.hidden=false;
  indicator.dataset.state=state.syncState;
  const label=$('sync-label');
  const retryBtn=$('retry-sync');
  const rollbackBtn=$('rollback-sync');
  if(state.syncState==='syncing'){
    label.textContent=state.pendingOps>1?`同步中（${state.pendingOps} 项）…`:'同步中…';
    actions.hidden=true;
    $('reauth').hidden=true;
    status('改动已立即生效，正在后台同步到云端…');
    return;
  }
  if(state.syncState==='synced'){
    label.textContent='已同步';
    actions.hidden=true;
    $('reauth').hidden=true;
    status('所有改动已同步到云端，其他设备重新加载即可看到。');
    if(currentToastTone==='error'){
      showToast({tone:'success',icon:'✓',text:'云端同步已恢复并保存完成',duration:2600});
    }
    return;
  }
  if(state.syncState==='error' && state.syncError){
    const err=state.syncError;
    label.textContent=err.isConflict?'云端版本冲突':err.isAuthError?'登录已过期':`同步失败（${Math.max(1,state.pendingOps)} 项未保存）`;
    actions.hidden=false;
    retryBtn.hidden=err.isConflict;
    retryBtn.textContent=err.isAuthError?'登录后重试':'立即重试';
    rollbackBtn.textContent=err.isConflict?'加载云端最新':'撤销未保存改动';
    $('reauth').hidden=!err.isAuthError;
    status(err.message,true);
    const toastActions=[];
    if(err.isAuthError){
      toastActions.push({label:'重新登录 ↗',href:'/admin/'});
      toastActions.push({label:'重试保存',primary:true,onClick:()=>store.flush()});
    }else if(err.isConflict){
      toastActions.push({label:'导出备份',onClick:()=>$('export').click()});
      toastActions.push({label:'加载云端最新',primary:true,onClick:()=>reload(false,false,true)});
    }else{
      toastActions.push({label:'立即重试',primary:true,onClick:()=>store.flush()});
    }
    showToast({
      tone:'error',
      icon:'⚠',
      text:err.isConflict?'其他设备已更新收藏，当前改动暂未写入云端':err.isAuthError?'登录已过期，本地改动已暂存在当前页':`云端同步失败：${err.message}`,
      duration:0,
      actions:toastActions
    });
    return;
  }
  label.textContent='云端已连接';
  actions.hidden=true;
}
function updateOrderSummary(){
  const summary=$('order-summary');
  if(!summary)return;
  const val=$('record-order').value || '1';
  summary.textContent=(editingExisting || orderTouched)?`排序设置（当前 #${val}）`:`排序设置（自动排末尾 #${val}）`;
}
function syncAutoOrderForLink(){
  if(!editingExisting && kind==='link' && !orderTouched && $('link-category').value){
    $('record-order').value=nextLinkOrder(store.document,$('link-category').value);
    updateOrderSummary();
  }
}
function renderQuickCategoryPicks(){
  const box=$('category-quick-picks');
  if(!box || kind!=='link' || !store.document){if(box)box.hidden=true;return;}
  const choices=buildQuickCategoryChoices(store.document,{
    suggestedId:currentSuggestion?.categoryId || '',
    recentIds:recentCategoryIds,
    activePage:active,
    limit:5
  });
  box.replaceChildren();
  if(!choices.length){box.hidden=true;return;}
  box.hidden=false;
  const currentId=$('link-category').value;
  for(const choice of choices){
    const label=choice.tag==='推荐'?`★ ${choice.name}`:choice.name;
    const chip=button(label,()=>{
      categoryTouched=true;
      if($('category-filter').value){
        $('category-filter').value='';
        populateCategories(choice.id,'');
      }else{
        $('link-category').value=choice.id;
      }
      syncAutoOrderForLink();
      renderQuickCategoryPicks();
    },choice.tag==='推荐'?'quick-pick is-recommended':'quick-pick');
    chip.setAttribute('aria-pressed',String(choice.id===currentId));
    if(choice.tag==='推荐')chip.title='根据同域名收藏自动推荐';
    else if(choice.tag==='最近')chip.title='最近新增过的分类';
    box.append(chip);
  }
}
function populateCategories(selected,filterText=''){
  const select=$('link-category');
  select.replaceChildren();
  const matched=filterCategoriesByQuery(sorted(store.document.categories),filterText);
  if(!matched.length){
    const empty=element('option','没有匹配的分类，请修改筛选词');
    empty.value='';
    empty.disabled=true;
    select.append(empty);
    select.value='';
    return;
  }
  const activeTabs=currentTabs();
  const tabLabels=new Map(activeTabs);
  const grouped=new Map();
  for(const category of matched){
    const page=category.page || 'fragment-1';
    if(!grouped.has(page))grouped.set(page,[]);
    grouped.get(page).push(category);
  }
  const orderedPages=[...activeTabs.map(([id])=>id),...[...grouped.keys()].filter(p=>!tabLabels.has(p))];
  for(const page of orderedPages){
    const list=grouped.get(page);
    if(!list?.length)continue;
    const optgroup=document.createElement('optgroup');
    optgroup.label=tabLabels.get(page) || page;
    for(const category of list){
      const option=element('option',category.name);
      option.value=category.id;
      optgroup.append(option);
    }
    select.append(optgroup);
  }
  if(selected && matched.some(c=>c.id===selected))select.value=selected;
  else select.value=matched[0].id;
}
function trackClick(linkId){
  if(!linkId)return;
  saveUsageMap(recordLinkClick(usageMap,linkId));
  renderFrequent();
}
function updateDuplicateAndSuggestion(){
  const hint=$('form-hint');
  if(!hint || kind!=='link' || !store.document){if(hint)hint.hidden=true;return;}
  const urlVal=$('link-url').value;
  const match=findExistingLinkByUrl(store.document,urlVal);
  currentSuggestion=editingExisting?null:suggestCategoryIdForUrl(store.document,urlVal);
  if(currentSuggestion && !categoryTouched){
    if($('category-filter').value){
      $('category-filter').value='';
      populateCategories(currentSuggestion.categoryId,'');
    }else{
      $('link-category').value=currentSuggestion.categoryId;
    }
    syncAutoOrderForLink();
  }
  renderQuickCategoryPicks();
  if(match && match.link.id!==$('record-id').value){
    hint.textContent=`提示：该网址已在「${match.categoryName}」中收藏过（${match.link.text}）。`;
    hint.hidden=false;
  }else if(currentSuggestion && !categoryTouched){
    hint.textContent=`已根据同站收藏自动选中「${currentSuggestion.categoryName}」，点上方胶囊可秒换分类。`;
    hint.hidden=false;
  }else{
    hint.textContent='';
    hint.hidden=true;
  }
}
async function copyLocalUrl(text,href){
  try{
    await navigator.clipboard.writeText(href);
    status(`已复制「${text}」本地地址到剪贴板，在新标签页地址栏粘贴回车即可打开（浏览器禁止网页直接打开本地链接）。`);
  }catch{
    window.prompt('浏览器禁止网页直接打开本地链接，请复制后在新标签页粘贴打开：',href);
  }
}
function bindBookmarkLink(anchor,link,protocol){
  const copyOnly=isCopyOnlyProtocol(protocol);
  if(copyOnly){
    anchor.dataset.copyOnly='1';
    anchor.title=`${link.title ? `${link.title} · ` : ''}点击复制本地路径：${link.href}`;
  }
  anchor.addEventListener('click',event=>{
    trackClick(link.id);
    if(copyOnly){
      event.preventDefault();
      copyLocalUrl(link.text,link.href);
    }
  });
  anchor.addEventListener('auxclick',event=>{
    if(event.button===1){
      trackClick(link.id);
      if(copyOnly){
        event.preventDefault();
        copyLocalUrl(link.text,link.href);
      }
    }
  });
}
function renderFrequent(){
  const section=$('frequent');
  if(!section)return;
  const query=$('search').value.trim();
  const items=selectFrequentLinks(store.document,usageMap,8);
  if(!items.length || query){section.hidden=true;return;}
  section.hidden=false;
  section.classList.toggle('is-collapsed',frequentCollapsed);
  $('frequent-count').textContent=String(items.length).padStart(2,'0');
  $('toggle-frequent').textContent=frequentCollapsed?'展开':'收起';
  $('toggle-frequent').setAttribute('aria-expanded',String(!frequentCollapsed));
  const list=$('frequent-list');
  list.hidden=frequentCollapsed;
  list.replaceChildren();
  for(const item of items){
    let url;try{url=new URL(item.href);}catch{continue;}
    const anchor=element('a',item.text,'frequent-chip');
    anchor.href=item.href;
    anchor.target='_blank';
    anchor.rel='noopener noreferrer';
    anchor.title=item.title?`${item.categoryName} · ${item.title}`:`${item.categoryName} · ${item.href}`;
    anchor.dataset.bookmarkId=item.id;
    bindBookmarkLink(anchor,item,url.protocol);
    list.append(anchor);
  }
}
function populateCategoryPages(selected){
  const select=$('category-page');
  if(!select)return;
  const previous=selected || select.value;
  select.replaceChildren();
  for(const [id,label] of currentTabs()){
    const option=element('option',label);
    option.value=id;
    select.append(option);
  }
  if(previous)select.value=previous;
}
function render(){
  const data=store.document;if(!data)return;
  const count=Object.values(data.links).flat().length;
  $('summary').textContent=`${data.categories.length} 个分类 · ${count} 个网址`;
  populateCategoryPages();
  $('tabs').replaceChildren();
  for(const [id,label] of currentTabs()){
    const tab=button(label,()=>{active=id;render();$('tabs').querySelector('[aria-current=true]').focus()});
    tab.setAttribute('aria-current',String(active===id));
    if(allowed){
      tab.title='双击可重命名此标签页';
      tab.addEventListener('dblclick',()=>openTabsEditor(id));
    }
    $('tabs').append(tab);
  }
  if(allowed){
    const renameBtn=button('✎ 改标签名',()=>openTabsEditor(active),'tab-rename-btn');
    renameBtn.setAttribute('aria-label','编辑标签页名称');
    $('tabs').append(renameBtn);
  }
  const query=$('search').value.trim().toLowerCase();
  renderFrequent();
  const container=$('collections');container.replaceChildren();
  let firstMarked=false;
  for(const category of sorted(data.categories)){
    if(!query && category.page!==active)continue;
    const group=sorted(data.links[category.id]||[]).filter(link=>!query || [category.name,link.text,link.href,link.title].join(' ').toLowerCase().includes(query));
    if(query && !group.length && !category.name.toLowerCase().includes(query))continue;
    const section=element('section',undefined,'category');section.dataset.categoryId=category.id;const heading=element('div',undefined,'category-head');if(highlightTarget?.kind==='category' && highlightTarget.id===category.id)heading.classList.add('is-just-saved');heading.append(element('h2',category.name));const total=element('span',String(group.length).padStart(2,'0'),'category-count');total.setAttribute('aria-label',`${group.length} 个网址`);heading.append(total);
    if(allowed){
      const catActions=element('div',undefined,'category-actions');
      const quickAddBtn=button('+ 新增',()=>openLink(null,category.id),'category-add');
      quickAddBtn.dataset.addCategoryId=category.id;
      quickAddBtn.setAttribute('aria-label',`在 ${category.name} 下新增网址`);
      const editCatBtn=button('编辑分类',()=>openCategory(category));
      catActions.append(quickAddBtn,editCatBtn);
      heading.append(catActions);
    }
    const grid=element('div',undefined,'link-grid');
    for(const link of group){
      const item=element('div',undefined,'bookmark');
      item.dataset.bookmarkId=link.id;
      if(highlightTarget?.kind==='link' && highlightTarget.id===link.id)item.classList.add('is-just-saved');
      if(query && !firstMarked){item.classList.add('top-match');firstMarked=true;}
      const anchor=element('a',link.text);
      let url;try{url=new URL(link.href)}catch{continue}
      if(!isAllowedBookmarkProtocol(url.protocol))continue;
      anchor.href=link.href;anchor.target='_blank';anchor.rel='noopener noreferrer';anchor.title=link.title || link.href;anchor.dataset.bookmarkId=link.id;
      bindBookmarkLink(anchor,link,url.protocol);
      item.append(anchor);
      if(allowed){const edit=button('编辑',()=>openLink(link,category.id));edit.dataset.editBookmarkId=link.id;edit.setAttribute('aria-label',`编辑 ${link.text}`);item.append(edit);}
      grid.append(item);
    }
    section.append(heading,grid);if(!group.length)section.append(element('p','暂无网址', 'muted'));container.append(section);
  }
  if(!container.children.length)container.append(element('p',query?'没有找到匹配的收藏。':'这个标签页还没有分类。','empty'));
  if(highlightTarget){
    if(highlightClearTimer)clearTimeout(highlightClearTimer);
    highlightClearTimer=setTimeout(()=>{
      highlightTarget=null;
      for(const node of document.querySelectorAll('.is-just-saved'))node.classList.remove('is-just-saved');
      highlightClearTimer=null;
    },1200);
  }
}
function scrollAndFocusHighlight(target){
  if(!target)return;
  const selector=target.kind==='category'
    ? `.category[data-category-id="${CSS.escape(target.id)}"] .category-head`
    : `.bookmark[data-bookmark-id="${CSS.escape(target.id)}"]`;
  const node=document.querySelector(selector);
  if(!node)return;
  const rect=node.getBoundingClientRect();
  if(rect.top<24 || rect.bottom>window.innerHeight-24){
    node.scrollIntoView({block:'nearest',behavior:'smooth'});
  }
  const focusable=target.kind==='category'?node.querySelector('.category-add'):node.querySelector('button,a');
  focusable?.focus({preventScroll:true});
}
function restoreFocusAfterDelete(target){
  if(target?.kind==='link'){
    const btn=document.querySelector(`[data-edit-bookmark-id="${CSS.escape(target.id)}"]`);
    if(btn){btn.focus({preventScroll:true});return;}
  }
  if(target?.kind==='category-add'){
    const btn=document.querySelector(`[data-add-category-id="${CSS.escape(target.id)}"]`);
    if(btn){btn.focus({preventScroll:true});return;}
  }
  $('add-link')?.focus({preventScroll:true});
}
function configureEditor(type,existing){
  if(!allowed || !store.document || loading)return false;
  lastTrigger=document.activeElement instanceof HTMLElement?document.activeElement:null;
  kind=type;editingExisting=existing;dirty=false;orderTouched=existing;categoryTouched=existing;currentSuggestion=null;$('editor-form').reset();$('form-error').textContent='';$('form-recovery').hidden=true;
  if($('form-hint')){$('form-hint').textContent='';$('form-hint').hidden=true;}
  if($('category-filter'))$('category-filter').value='';
  if($('order-details'))$('order-details').open=false;
  $('link-fields').hidden=type!=='link';$('category-fields').hidden=type!=='category';
  $('link-name').required=type==='link';$('link-url').required=type==='link';$('link-category').required=type==='link';$('category-name').required=type==='category';
  $('delete-confirmation').hidden=true;$('delete').hidden=!existing;$('editor-title').textContent=`${existing?'编辑':'新增'}${type==='link'?'网址':'分类'}`;return true;
}
function openLink(link,categoryId,prefill=null){
  if(!configureEditor('link',!!link))return;
  if(!store.document.categories.length){status('请先新增一个分类。',true);return;}
  const lockedCategory=Boolean(link || categoryId);
  categoryTouched=lockedCategory;
  currentSuggestion=!link && prefill?.url ? suggestCategoryIdForUrl(store.document,prefill.url) : null;
  const recentValid=recentCategoryIds.find(id=>store.document.categories.some(c=>c.id===id));
  const defaultCategoryId=categoryId || currentSuggestion?.categoryId || recentValid || store.document.categories.find(c=>c.page===active)?.id || store.document.categories[0]?.id;
  populateCategories(defaultCategoryId,'');
  const chosenCategory=$('link-category').value || defaultCategoryId;
  $('record-id').value=link?.id || `link-${crypto.randomUUID()}`;
  $('link-name').value=link?.text ?? prefill?.title ?? '';
  $('link-url').value=link?.href ?? prefill?.url ?? '';
  $('link-note').value=link?.title || '';
  $('record-order').value=link?.seq ?? nextLinkOrder(store.document,chosenCategory);
  updateOrderSummary();
  updateDuplicateAndSuggestion();
  $('editor').showModal();
  if(prefill){$('save').focus();}
  else if(!link && categoryId){$('link-name').focus();}
}
function openCategory(category){
  if(!configureEditor('category',!!category))return;
  const chosenPage=category?.page || active;
  populateCategoryPages(chosenPage);
  $('record-id').value=category?.id || `category-${crypto.randomUUID()}`;
  $('category-name').value=category?.name || '';
  $('category-page').value=chosenPage;
  $('record-order').value=category?.seq ?? String(nextCategoryOrder(store.document,chosenPage));
  updateOrderSummary();
  $('editor').showModal();
}
function openTabsEditor(focusTabId=active){
  if(!allowed || !store.document || loading)return;
  lastTrigger=document.activeElement instanceof HTMLElement?document.activeElement:null;
  tabsDirty=false;
  $('tabs-error').textContent='';
  $('tabs-recovery').hidden=true;
  const fields=$('tabs-fields');
  fields.replaceChildren();
  const activeTabs=currentTabs();
  const defaultMap=new Map(DEFAULT_TABS);
  const counts=new Map();
  for(const c of store.document.categories)counts.set(c.page,(counts.get(c.page)||0)+1);
  let targetInput=null;
  activeTabs.forEach(([id,label],index)=>{
    const fallback=defaultMap.get(id) || id;
    const catCount=counts.get(id) || 0;
    const inputId=`tab-label-${id}`;
    const lbl=element('label',`标签 ${index+1}（默认：${fallback} · ${catCount} 个分类）`);
    lbl.htmlFor=inputId;
    const input=document.createElement('input');
    input.id=inputId;
    input.name=id;
    input.type='text';
    input.maxLength=24;
    input.required=true;
    input.value=label;
    input.placeholder=fallback;
    fields.append(lbl,input);
    if(id===focusTabId)targetInput=input;
  });
  $('tabs-dialog').showModal();
  if(targetInput){targetInput.focus();targetInput.select();}
}
function closeTabsEditor(){
  if(tabsDirty && !confirm('放弃尚未保存的标签名修改？'))return;
  tabsDirty=false;
  $('tabs-dialog').close();
  if(lastTrigger?.isConnected)lastTrigger.focus({preventScroll:true});
}
function saveTabs(){
  if(loading)return;
  if(!$('tabs-form').reportValidity())return;
  const nextLabels={};
  for(const [id] of DEFAULT_TABS){
    const input=$(`tab-label-${id}`);
    if(input)nextLabels[id]=input.value.trim();
  }
  $('tabs-error').textContent='';
  try{
    store.commitOptimistic(editTabLabels(store.document,nextLabels));
  }catch(error){
    $('tabs-error').textContent=error.message;
    return;
  }
  tabsDirty=false;
  $('tabs-dialog').close();
  render();
  showToast({tone:'success',icon:'✓',text:'标签页名称已更新',duration:3000});
  if(lastTrigger?.isConnected)lastTrigger.focus({preventScroll:true});
}
function formInput(){const id=$('record-id').value;return kind==='link'?{id,categoryId:$('link-category').value,text:$('link-name').value.trim(),href:$('link-url').value.trim(),title:$('link-note').value.trim(),seq:String(Number($('record-order').value))}:{id,name:$('category-name').value.trim(),page:$('category-page').value,seq:Number($('record-order').value)};}
function undoDelete(deletedRecord){
  if(!deletedRecord || !store.document)return;
  try{
    const restored=restoreDeletedRecord(store.document,deletedRecord);
    store.commitOptimistic(restored);
  }catch(error){
    showToast({tone:'error',icon:'⚠',text:error.message,duration:4500});
    return;
  }
  if(deletedRecord.kind==='category'){
    if(!$('search').value.trim())active=deletedRecord.category.page;
    highlightTarget={kind:'category',id:deletedRecord.category.id};
  }else{
    const cat=store.document.categories.find(c=>c.id===deletedRecord.categoryId);
    if(cat && !$('search').value.trim())active=cat.page;
    highlightTarget={kind:'link',id:deletedRecord.link.id};
  }
  render();
  scrollAndFocusHighlight(highlightTarget);
  showToast({
    tone:'success',
    icon:'✓',
    text:`已恢复「${deletedRecord.kind==='category'?deletedRecord.category.name:deletedRecord.link.text}」`,
    duration:3000
  });
}
function save(action){
  if(loading)return;
  if(action!=='delete' && !$('editor-form').reportValidity())return;
  const input=formInput();
  if(editingExisting && action!=='delete'){
    const exists=kind==='category'?store.document.categories.some(c=>c.id===input.id):Object.values(store.document.links).flat().some(l=>l.id===input.id);
    if(!exists){$('form-error').textContent='此条目已被删除。输入已保留，请复制需要的内容后新增。';return;}
  }
  let deletedRecord=null,deletedLabel='',nextFocusTarget=null;
  if(action==='delete'){
    if(kind==='link'){
      for(const category of store.document.categories){
        const list=sorted(store.document.links[category.id]||[]);
        const idx=list.findIndex(item=>item.id===input.id);
        if(idx>=0){
          deletedRecord={kind:'link',categoryId:category.id,category:structuredClone(category),link:structuredClone(list[idx])};
          deletedLabel=list[idx].text;
          const neighbor=list[idx+1] || list[idx-1];
          nextFocusTarget=neighbor?{kind:'link',id:neighbor.id}:{kind:'category-add',id:category.id};
          break;
        }
      }
    }else{
      const cat=store.document.categories.find(c=>c.id===input.id);
      if(cat){
        deletedRecord={kind:'category',category:structuredClone(cat),links:structuredClone(store.document.links[cat.id]||[])};
        deletedLabel=cat.name;
      }
    }
  }
  $('form-error').textContent='';
  try{
    const nextDoc=editDocument(store.document,kind,action,input);
    store.commitOptimistic(nextDoc);
  }catch(error){
    $('form-error').textContent=error.message;
    return;
  }
  if(kind==='link' && action==='save')rememberCategory(input.categoryId);
  dirty=false;
  $('editor').close();
  const query=$('search').value.trim();
  if(action==='delete'){
    highlightTarget=null;
    render();
    restoreFocusAfterDelete(nextFocusTarget);
    const countText=deletedRecord?.kind==='category' && deletedRecord.links.length?`（含 ${deletedRecord.links.length} 个网址）`:'';
    showToast({
      tone:'undo',
      icon:'↺',
      text:`已删除「${deletedLabel || (kind==='category'?'分类':'网址')}」${countText}`,
      duration:6500,
      actions:deletedRecord?[{label:'撤销',primary:true,onClick:()=>undoDelete(deletedRecord)}]:[]
    });
    return;
  }
  if(kind==='category'){
    if(!query && input.page)active=input.page;
    highlightTarget={kind:'category',id:input.id};
    render();
    scrollAndFocusHighlight(highlightTarget);
    showToast({
      tone:'success',
      icon:'✓',
      text:editingExisting?`已更新分类「${input.name}」`:`已新增分类「${input.name}」`,
      duration:3200
    });
    return;
  }
  const targetCat=store.document.categories.find(c=>c.id===input.categoryId);
  const onAnotherTab=Boolean(!query && targetCat && targetCat.page!==active);
  highlightTarget={kind:'link',id:input.id};
  render();
  if(!onAnotherTab){
    scrollAndFocusHighlight(highlightTarget);
    showToast({
      tone:'success',
      icon:'✓',
      text:editingExisting?`已更新「${input.text}」`:`已新增「${input.text}」`,
      duration:3200
    });
  }else{
    const tabName=currentTabs().find(([id])=>id===targetCat.page)?.[1] || '';
    showToast({
      tone:'success',
      icon:'✓',
      text:`${editingExisting?'已移至':'已新增到'}「${tabName} · ${targetCat.name}」`,
      duration:5000,
      actions:[{
        label:'前往查看',
        primary:true,
        onClick:()=>{
          active=targetCat.page;
          highlightTarget={kind:'link',id:input.id};
          render();
          scrollAndFocusHighlight(highlightTarget);
          hideToast();
        }
      }]
    });
  }
}
async function reload(keepForm=false,keepTabs=false,force=false){
  if(loading)return;
  if(store.saving){status('正在后台同步刚才的改动，请稍等片刻…');return;}
  if(store.hasPending && !force && !confirm('当前还有未同步到云端的改动，重新加载将覆盖这些本地改动，确定继续吗？'))return;
  loading=true;$('reload').disabled=true;$('reload-editor').disabled=true;if($('reload-tabs'))$('reload-tabs').disabled=true;
  try{
    await store.load();
    render();
    if(currentToastTone==='error')hideToast();
    if(keepForm){populateCategories($('link-category').value,$('category-filter')?.value || '');updateDuplicateAndSuggestion();$('form-error').textContent='已读取最新收藏，表单输入已保留，请核对后保存。';}
    if(keepTabs){$('tabs-error').textContent='已读取最新收藏，标签名输入已保留，请核对后保存。';}
    status('已读取云端最新收藏。');
  }
  catch(error){status(error.message,true);if(keepForm)$('form-error').textContent=error.message;if(keepTabs)$('tabs-error').textContent=error.message;}
  finally{loading=false;$('reload').disabled=false;$('reload-editor').disabled=false;if($('reload-tabs'))$('reload-tabs').disabled=false;}
}
function closeEditor(){if(dirty && !confirm('放弃尚未保存的输入？'))return;dirty=false;$('editor').close();if(lastTrigger?.isConnected)lastTrigger.focus({preventScroll:true});}
function openBookmarkletDialog(){
  const href=buildBookmarkletHref(location.origin);
  $('bookmarklet-link').href=href;
  $('bookmarklet-tip').textContent='如果不方便拖拽，可点「复制脚本代码」，在浏览器新建书签并把代码粘贴到「网址」栏。';
  $('bookmarklet-dialog').showModal();
}
$('editor').addEventListener('cancel',event=>{event.preventDefault();closeEditor()});$('cancel').addEventListener('click',closeEditor);$('editor-form').addEventListener('input',event=>{if(event.target.id!=='category-filter')dirty=true;});
$('record-order').addEventListener('input',()=>{orderTouched=true;updateOrderSummary();});
$('link-category').addEventListener('change',()=>{categoryTouched=true;syncAutoOrderForLink();renderQuickCategoryPicks();});
$('category-filter').addEventListener('input',()=>{populateCategories($('link-category').value,$('category-filter').value);syncAutoOrderForLink();renderQuickCategoryPicks();});
$('category-page').addEventListener('change',()=>{if(!editingExisting && kind==='category' && !orderTouched){$('record-order').value=String(nextCategoryOrder(store.document,$('category-page').value));updateOrderSummary();}});
$('link-url').addEventListener('input',updateDuplicateAndSuggestion);
$('editor-form').addEventListener('submit',event=>{event.preventDefault();save('save')});
$('editor-form').addEventListener('keydown',event=>{if((event.metaKey || event.ctrlKey) && event.key==='Enter'){event.preventDefault();save('save');}});
$('delete').addEventListener('click',()=>{$('delete-message').textContent=kind==='category'?'删除这个分类及其中的全部网址？删除后仍可点右下角「撤销」恢复。':'确定删除这个网址？删除后仍可点右下角「撤销」恢复。';$('delete-confirmation').hidden=false;$('delete-confirmation').scrollIntoView({block:'nearest',behavior:'smooth'});$('confirm-delete').focus();});
$('confirm-delete').addEventListener('click',()=>save('delete'));$('keep-record').addEventListener('click',()=>{$('delete-confirmation').hidden=true;$('delete').focus();});
$('retry-sync')?.addEventListener('click',()=>{store.flush();});
$('rollback-sync')?.addEventListener('click',()=>{
  if(store.syncError?.isConflict){reload(false,false,true);return;}
  if(!confirm('撤销尚未同步到云端的本地改动，恢复为云端最新版本？'))return;
  if(store.rollback()){render();hideToast();status('已恢复为云端最新版本。');}
});
$('toast-close')?.addEventListener('click',()=>hideToast());
$('toast')?.addEventListener('mouseenter',()=>{
  if(toastHideTimer){clearTimeout(toastHideTimer);toastHideTimer=null;toastRemaining=Math.max(800,toastRemaining-(Date.now()-toastShownAt));}
});
$('toast')?.addEventListener('mouseleave',()=>{
  if(!$('toast').hidden && toastDuration>0)scheduleToastDismiss(toastRemaining);
});
$('toast')?.addEventListener('focusin',()=>{
  if(toastHideTimer){clearTimeout(toastHideTimer);toastHideTimer=null;toastRemaining=Math.max(1200,toastRemaining-(Date.now()-toastShownAt));}
});
$('toast')?.addEventListener('focusout',event=>{
  if(!$('toast').hidden && toastDuration>0 && !$('toast').contains(event.relatedTarget))scheduleToastDismiss(toastRemaining);
});
store.subscribe(syncUI);
$('search').addEventListener('input',render);
$('search').addEventListener('keydown',event=>{
  if(event.key==='Enter'){
    const query=$('search').value.trim();
    if(!query)return;
    const first=$('collections').querySelector('.bookmark > a');
    if(!first)return;
    event.preventDefault();
    trackClick(first.dataset.bookmarkId);
    if(first.dataset.copyOnly==='1'){
      copyLocalUrl(first.textContent,first.href);
    }else{
      window.open(first.href,'_blank','noopener,noreferrer');
      status(`已打开「${first.textContent}」。`);
    }
  }else if(event.key==='Escape'){
    if($('search').value){event.preventDefault();$('search').value='';render();}
    else{$('search').blur();}
  }
});
$('clear-search').addEventListener('click',()=>{$('search').value='';render();$('search').focus()});$('reload').addEventListener('click',()=>reload());$('reload-editor').addEventListener('click',()=>reload(true));
$('add-link').addEventListener('click',()=>openLink());$('add-category').addEventListener('click',()=>openCategory());
$('quick-add-tool').addEventListener('click',openBookmarkletDialog);
$('close-bookmarklet').addEventListener('click',()=>$('bookmarklet-dialog').close());
$('bookmarklet-link').addEventListener('click',event=>{event.preventDefault();$('bookmarklet-tip').textContent='请直接按住绿色按钮拖到浏览器书签栏（不要直接点击）。';});
$('copy-bookmarklet').addEventListener('click',async()=>{
  const href=buildBookmarkletHref(location.origin);
  try{await navigator.clipboard.writeText(href);$('bookmarklet-tip').textContent='已复制脚本代码！在浏览器新建书签，把刚才复制的内容粘贴到「网址」栏即可。';}
  catch{$('bookmarklet-tip').textContent='当前环境无法自动复制，请直接拖动左侧绿色按钮到浏览器书签栏。';}
});
$('toggle-frequent').addEventListener('click',()=>{saveFrequentCollapsed(!frequentCollapsed);renderFrequent();});
$('clear-frequent').addEventListener('click',()=>{saveUsageMap({});renderFrequent();status('已清空本机最近常点记录。');});
$('export').addEventListener('click',()=>{const href=URL.createObjectURL(new Blob([JSON.stringify(store.document,null,2)],{type:'application/json'}));const anchor=element('a');anchor.href=href;anchor.download=`wasabi-bookmarks-${new Date().toISOString().slice(0,10)}.json`;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(href),1000);});
$('tabs-dialog').addEventListener('cancel',event=>{event.preventDefault();closeTabsEditor();});
$('cancel-tabs').addEventListener('click',closeTabsEditor);
$('tabs-form').addEventListener('input',()=>{tabsDirty=true;});
$('tabs-form').addEventListener('submit',event=>{event.preventDefault();saveTabs();});
$('reload-tabs').addEventListener('click',()=>reload(false,true));
$('reset-tabs').addEventListener('click',()=>{
  for(const [id,fallback] of DEFAULT_TABS){const input=$(`tab-label-${id}`);if(input)input.value=fallback;}
  tabsDirty=true;
  $('tabs-error').textContent='';
});
populateCategoryPages();
window.addEventListener('beforeunload',event=>{if(dirty || tabsDirty || store.saving || store.hasPending){event.preventDefault();event.returnValue='';}});
document.addEventListener('keydown',event=>{if(event.key==='/' && !event.ctrlKey && !event.metaKey && !event.altKey && !$('editor').open && !$('bookmarklet-dialog').open && !$('tabs-dialog').open && !event.target.closest('input,textarea,select,[contenteditable]')){event.preventDefault();$('search').focus();}});
async function start(){
  if(admin){
    $('heading').textContent='管理我的收藏';
    $('manage').textContent='浏览收藏';
    $('manage').href='/';
    loading=true;
    $('reload').disabled=true;
    const [sessionResult,docResult]=await Promise.allSettled([
      store.request('/admin/api/session'),
      store.load()
    ]);
    loading=false;
    $('reload').disabled=false;
    if(sessionResult.status==='fulfilled'){
      allowed=true;
      $('admin-actions').hidden=false;
      $('logout').hidden=false;
      syncUI({syncState:store.syncState,syncError:store.syncError,pendingOps:store.pendingOps,saving:store.saving,hasPending:store.hasPending});
    }else{
      status(sessionResult.reason?.message || '请先使用管理员邮箱登录。',true);
      $('reauth').hidden=false;
    }
    if(docResult.status==='fulfilled'){
      render();
      if(allowed)status('已连接云端，新增与删除即时生效并自动同步。');
    }else if(allowed){
      status(docResult.reason?.message || '加载失败，请重试。',true);
    }
    if(allowed && store.document && !quickAddHandled){
      const quickAdd=parseQuickAddParams(location.search);
      if(quickAdd){
        quickAddHandled=true;
        history.replaceState(null,'',location.pathname);
        openLink(null,null,quickAdd);
        status('已自动填入当前网页信息，选好分类后点「保存」即可。');
      }
    }
    return;
  }
  await reload();
}
start();
