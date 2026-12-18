# This Source Code Form is subject to the terms of the Mozilla Public License,
# v. 2.0. If a copy of the MPL was not distributed with this file, You can
# obtain one at https://mozilla.org/MPL/2.0/.
# Copyright (c) 2026 KATR Software Inc.

"""Fake SMTP (12525) and POP3 (12110) servers on 127.0.0.1 for the tests."""
import socketserver, threading, os, sys, time
D = sys.argv[1]
class Smtp(socketserver.StreamRequestHandler):
    def handle(self):
        w=lambda s:self.wfile.write((s+"\r\n").encode())
        w("220 t")
        while True:
            l=self.rfile.readline()
            if not l: return
            c=l.decode("latin1").strip().upper()
            if c.startswith("EHLO") or c.startswith("HELO"): w("250 t")
            elif c=="DATA":
                w("354 go"); data=[]
                while True:
                    x=self.rfile.readline()
                    if x in (b".\r\n",b""): break
                    data.append(x)
                open(os.path.join(D,"sent-%d.eml"%time.time_ns()),"wb").write(b"".join(data)); w("250 ok")
            elif c=="QUIT": w("221 bye"); return
            else: w("250 ok")
MAIL=[b"From: news@newsletter.com\r\nTo: me@test.local\r\nSubject: pop-incoming\r\nMessage-ID: <pop1@t>\r\nDate: Thu, 17 Dec 2026 10:00:00 +0000\r\n\r\nhello\r\n"]
class Pop(socketserver.StreamRequestHandler):
    def handle(self):
        w=lambda s:self.wfile.write((s+"\r\n").encode())
        f=os.path.join(D,"pop.on")
        msgs=[MAIL[0].replace(b"pop1@t",open(f,"rb").read()+b"@t")] if os.path.exists(f) else []
        w("+OK t")
        while True:
            l=self.rfile.readline()
            if not l: return
            p=l.decode("latin1").split(); c=p[0].upper() if p else ""
            if c=="CAPA": w("+OK"); w("USER"); w("UIDL"); w(".")
            elif c in("USER","PASS","NOOP","DELE","RSET"): w("+OK")
            elif c=="STAT": w("+OK %d %d"%(len(msgs),sum(map(len,msgs))))
            elif c in("LIST","UIDL"):
                w("+OK")
                for i,m in enumerate(msgs,1): w("%d %s"%(i,len(m) if c=="LIST" else "uid%d"%i))
                w(".")
            elif c=="RETR": w("+OK"); self.wfile.write(msgs[int(p[1])-1]); w(".")
            elif c=="QUIT": w("+OK"); return
            else: w("-ERR")
class S(socketserver.ThreadingTCPServer): daemon_threads=True
for port,h in ((12525,Smtp),(12110,Pop)):
    threading.Thread(target=S(("127.0.0.1",port),h).serve_forever,daemon=True).start()
time.sleep(1000)
