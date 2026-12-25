import math
def ease(x): x=min(1,max(0,x)); return .5-.5*math.cos(math.pi*x)
def phase(u,lift):
    """u in 0..1 through one 3 s rep -> (position, glow). lift: which half is the effort."""
    if lift=='hold': x=.5-.5*math.cos(2*math.pi*u); return x,.70+.30*x   # breathing
    a,b,c=.42,.48,.86      # go, hold, return, rest
    s=ease(u/a) if u<a else 1 if u<b else 1-ease((u-b)/(c-b)) if u<c else 0
    lo,hi=.55,1.
    first=ease(min(1,u/.06))*(1-ease((u-a)/.06)) ; second=ease((u-a)/.06)*(1-ease((u-c)/.10))
    e=second if lift=='up' else ease(u/.08)*(1-ease((u-b)/.08))
    return s,lo+(hi-lo)*e
def moment(E,u):
    """position and glow for u in 0..1 through the clip; a 'cycle' runs once through (E.reps times) instead of there and back"""
    if E.lift!='cycle': return phase(u,E.lift)
    t=u*getattr(E,'reps',1)%1; return t,E.glow(t)
