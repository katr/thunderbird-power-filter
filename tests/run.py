# This Source Code Form is subject to the terms of the Mozilla Public License,
# v. 2.0. If a copy of the MPL was not distributed with this file, You can
# obtain one at https://mozilla.org/MPL/2.0/.
# Copyright (c) 2026 KATR Software Inc.

"""End-to-end tests: runs the add-on in a headless Thunderbird with a throwaway profile.

    python tests/run.py

Set THUNDERBIRD to the path of thunderbird.exe if it is not in the default place.
Takes about nine minutes (the timed triggers need real waiting). Needs ports 12525 and 12110 free on 127.0.0.1.
On success the last lines include "DONE fails=0". Opens (and closes) Notepad once.
"""
import os, sys, json, shutil, subprocess, tempfile, time, zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, "..", "power-filter")
THUNDERBIRD = os.environ.get("THUNDERBIRD", r"C:\Program Files\Mozilla Thunderbird\thunderbird.exe")
if not os.path.exists(THUNDERBIRD):
    sys.exit("Thunderbird not found. Set the THUNDERBIRD environment variable.")
D = tempfile.mkdtemp(prefix="power-filter-test-").replace("\\", "/")
TAG = os.path.basename(D)
ext = D+"/ext"; prof = D+"/profile"
for p in (ext, prof): shutil.rmtree(p, ignore_errors=True)
shutil.copytree(SRC, ext)
m = json.load(open(ext+"/manifest.json"))
m["permissions"] += ["compose","compose.send","accountsRead"]
m["background"]["scripts"] += ["test.js"]
m["experiment_apis"]["harness"] = {"schema":"h.json","parent":{"scopes":["addon_parent"],"paths":[["harness"]],"script":"harness.js"}}
json.dump(m, open(ext+"/manifest.json","w"))
names = ["log","makeFolder","add","state","empty","getNewMail","archive","snapshot","renameFolder","moveFolder","removeFolder","trashUri","history","closeAttempt","quit"]
json.dump([{"namespace":"harness","functions":[{"name":n,"type":"function","async":True,"parameters":[{"name":"a%d"%i,"type":"any"} for i in range({"log":1,"makeFolder":2,"add":3,"state":1,"empty":1,"archive":1,"snapshot":1,"renameFolder":2,"moveFolder":2,"removeFolder":1,"trashUri":1,"closeAttempt":1}.get(n,0))]} for n in names]}], open(ext+"/h.json","w"))
open(ext+"/harness.js","w").write(open(HERE+"/harness.js").read().replace("OUTPATH", json.dumps(os.path.normpath(D+"/results.txt"))))
open(ext+"/test.js","w").write("const SHOT=%s;\n"%json.dumps(os.path.normpath(D+"/shot.png")) + open(HERE+"/test.js").read())
os.makedirs(D+"/downloads"); os.makedirs(prof+"/extensions"); os.makedirs(prof+"/Mail/Local Folders"); os.makedirs(prof+"/Mail/pop")
with zipfile.ZipFile(prof+"/extensions/power-filter-now@katr.com.xpi","w") as z:
    for r,_,fs in os.walk(ext):
        for f in fs: z.write(os.path.join(r,f), os.path.relpath(os.path.join(r,f),ext))
prefs = {
 "devtools.console.stdout.chrome":True,"browser.dom.window.dump.enabled":True,"extensions.autoDisableScopes":0,"extensions.startupScanScopes":15,
 "mail.provider.suppress_dialog_on_startup":True,"mail.shell.checkDefaultClient":False,"mail.spotlight.firstRunDone":True,
 "datareporting.policy.dataSubmissionEnabled":False,"app.update.background.scheduling.enabled":False,"app.update.url":"http://127.0.0.1:9/",
 "mail.accountmanager.accounts":"account1,account2","mail.accountmanager.defaultaccount":"account2","mail.accountmanager.localfoldersserver":"server1",
 "mail.account.account1.server":"server1","mail.account.account2.server":"server2","mail.account.account2.identities":"id1",
 "mail.server.server1.type":"none","mail.server.server1.hostname":"Local Folders","mail.server.server1.userName":"nobody","mail.server.server1.name":"Local Folders",
 "mail.server.server1.directory-rel":"[ProfD]Mail/Local Folders",
 "mail.server.server2.type":"pop3","mail.server.server2.hostname":"127.0.0.1","mail.server.server2.port":12110,"mail.server.server2.userName":"me","mail.server.server2.name":"me@test.local",
 "mail.server.server2.directory-rel":"[ProfD]Mail/pop","mail.server.server2.socketType":0,"mail.server.server2.authMethod":3,"mail.server.server2.login_at_startup":False,"mail.server.server2.check_new_mail":False,"mail.server.server2.deferred_to_account":"",
 "mail.identity.id1.useremail":"me@test.local","mail.identity.id1.fullName":"Test","mail.identity.id1.smtpServer":"smtp1","mail.identity.id1.valid":True,
 "mail.identity.id1.fcc_folder":"mailbox://me@127.0.0.1/Sent","mail.identity.id1.fcc_folder_picker_mode":"1","mail.identity.id1.archive_folder":"mailbox://nobody@Local%20Folders/Archives",
 "mail.smtpservers":"smtp1","mail.smtp.defaultserver":"smtp1","mail.smtpserver.smtp1.hostname":"127.0.0.1","mail.smtpserver.smtp1.port":12525,"mail.smtpserver.smtp1.authMethod":1,"mail.smtpserver.smtp1.try_ssl":0,
 "browser.download.folderList":2,"browser.download.dir":os.path.normpath(D+"/downloads"),"browser.download.useDownloadDir":True,"browser.download.always_ask_before_handling_new_types":False, "mail.warn_on_send_accel_key":False,"mail.compose.big_attachments.notify":False,
}
open(prof+"/user.js","w").write("".join('user_pref(%s, %s);\n'%(json.dumps(k),json.dumps(v)) for k,v in prefs.items()))
srv = subprocess.Popen([sys.executable, HERE+"/servers.py", D])
tb = subprocess.Popen([THUNDERBIRD,"--headless","-no-remote","--wait-for-browser","-profile",os.path.normpath(prof)], stdout=open(D+"/tb.log","w"), stderr=subprocess.STDOUT)
start=time.time(); seen=""
while time.time()-start < 900:
    time.sleep(0.3)
    try: seen=open(D+"/results.txt").read()
    except OSError: continue
    want=[l for l in seen.splitlines() if l.startswith(("WANTPOP","RESETPOP"))]
    if want and want[-1].startswith("WANTPOP"): open(D+"/pop.on","w").write(want[-1].split()[1])
    elif os.path.exists(D+"/pop.on"): os.remove(D+"/pop.on")
    if "NOTEPAD" in seen and not globals().get("notepad_seen"):
        time.sleep(1.5)
        q="Get-CimInstance Win32_Process -Filter \"Name='notepad.exe'\" | Where-Object { $_.CommandLine -like '*"+TAG+"*power-filter.log*' } | ForEach-Object { $_.CommandLine; Stop-Process -Id $_.ProcessId }"
        out=subprocess.run(["powershell","-NoProfile","-Command",q],capture_output=True,text=True).stdout.strip()
        open(D+"/notepad.txt","w").write(out); notepad_seen=True
    if "DONE" in seen: break
time.sleep(3)
if tb.poll() is None: subprocess.run(["taskkill","/PID",str(tb.pid),"/T","/F"], capture_output=True)
srv.kill()
print(seen or "NO RESULTS")
fw=[f for f in os.listdir(D) if f.startswith("sent-")]
print("messages received by fake SMTP:", len(fw), [next((l for l in open(D+"/"+f,errors="replace") if l.startswith("Subject:")),"").strip() for f in fw])

print("notepad:", open(D+"/notepad.txt").read() if os.path.exists(D+"/notepad.txt") else "not run")

print("test files left in", D)
sys.exit(0 if "DONE fails=0" in seen else 1)
