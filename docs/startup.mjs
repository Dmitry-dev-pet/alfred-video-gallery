// Ordered module scripts run after parsing. If app.mjs or one of its static
// imports is empty, the normal entry point never starts. This script has
// no imports of its own until it needs the separate, same-release file tree.
const panel=document.getElementById("startup");
// A cached entry from before the startup panel may have already installed
// the Google sign-in script and consumed the bookmark. Never run it twice.
if(!panel.hidden&&!panel.dataset.initializing&&document.querySelector('script[src="https://accounts.google.com/gsi/client"]')){
  panel.hidden=true;
  document.getElementById("setup").hidden=false;
}
const theme=document.getElementById("galleryStyle");
if(theme&&!getComputedStyle(document.documentElement).getPropertyValue("--bg")){
  theme.href="./recovery/style.css";
}
if(!panel.hidden){
  if(!panel.dataset.initializing){
    document.getElementById("startupTitle").textContent="Повторяем загрузку галереи…";
    try{
      await import("./recovery/app.mjs");
    }catch{
      // The visible state below also covers an empty 200 response for app.mjs.
    }
  }
  if(!panel.hidden){
    document.getElementById("startupTitle").textContent="Не удалось загрузить галерею";
    document.getElementById("startupText").textContent=
      "Часть файлов сайта недоступна. Повторите загрузку через несколько минут. Настройки Google менять не нужно.";
    const retry=document.getElementById("startupRetry");
    retry.addEventListener("click",()=>window.location.reload());
    retry.hidden=false;
  }
}
