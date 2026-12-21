package main

import "testing"

func TestCurrentCells(t *testing.T) {
	raw := `mSignalStrength=SignalStrength:{mLte=CellSignalStrengthLte: rsrp=-100 rsrq=-10 rssnr=0,mNr=CellSignalStrengthNr:{ ssRsrp = 2147483647 }}
mCellIdentity=CellIdentityLte:{ mCi=123456 mPci=109 mTac=2147483647 mEarfcn=100 mBands=[1] mMcc=460 mMnc=01 }
mCellInfo=[CellInfoLte:{mRegistered=NO}]
mSignalStrength=SignalStrength:{mLte=CellSignalStrengthLte: rsrp=2147483647,mNr=CellSignalStrengthNr:{ ssRsrp = -79 ssRsrq = -6 ssSinr = 0 }}
mCellIdentity=CellIdentityNr:{ mPci = 381 mTac = 1320159 mNrArfcn = 524910 mBands = [41] mMcc = 460 mMnc = 15 mNci = 51795107844 }
mCellInfo=[CellInfoNr:{ mRegistered=YES }]
mBarringInfo=BarringInfo {mCellIdentity=CellIdentityNr:{ mPci=999 }}`
	a := currentCells(raw)
	if len(a) != 2 {
		t.Fatal(a)
	}
	if a[0]["tac"] != "" || a[0]["rsrp"] != "-100" || a[0]["registered"] != false {
		t.Fatal(a[0])
	}
	if a[1]["cellId"] != "51795107844" || a[1]["sinr"] != "0" || a[1]["registered"] != true {
		t.Fatal(a[1])
	}
	if len(currentCells("")) != 0 {
		t.Fatal("empty fabricated")
	}
}
