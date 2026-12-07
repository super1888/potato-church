import React, {type ReactNode} from 'react';
import {cast,outline,type CastId,type Expression} from './cast';

type Paint = {ink:string; body:string; shade:string; accent:string};
type Parts = {paint:Paint; face:ReactNode; pose:Expression};

function God({paint:{body,shade,accent,ink},face,pose}:Parts) {
  const hand = {rest:0,happy:16,surprised:25,smug:-12,nervous:-19}[pose];
  return <>
    <g className="cast-crown" fill={accent}>
      <path d="M79 59C58 52 51 36 51 23C69 20 82 29 91 40C89 23 97 9 108 5C121 15 124 28 117 43C129 30 144 25 155 30C150 48 138 59 117 61Z"/>
      <path d="M82 55L69 38M108 50L110 26M125 53L140 41" stroke={ink} strokeWidth="2.5" fill="none"/>
    </g>
    <path fill={shade} d="M66 149C53 151 42 160 45 170C47 181 64 181 77 172C90 182 111 190 122 182C132 176 124 164 112 156Z"/>
    <path fill={body} d="M121 152C141 152 159 162 155 172C152 183 131 180 120 172C108 180 87 189 78 180C68 170 85 159 98 154Z"/>
    <path transform={'rotate(' + hand + ' 37 121)'} fill={body}
      d="M37 111C26 114 18 111 12 104C8 100 4 105 7 111C0 106 0 114 5 120C0 125 18 135 29 131L42 124Z"/>
    <path transform={'rotate(' + (-hand + (pose === 'smug' ? -19 : 0)) + ' 160 121)'} fill={body}
      d="M157 111C168 115 178 112 184 104C188 99 192 103 189 110C199 105 199 113 195 118C198 124 189 131 178 132L157 125Z"/>
    <path fill={body} d="M25 101C20 89 29 79 38 75C40 60 62 54 78 56C90 47 111 46 126 54C144 52 163 63 168 76C183 88 179 102 176 114C184 129 179 144 164 151C158 168 132 170 110 166C87 178 54 169 44 159C28 158 18 148 21 131C14 119 19 106 25 101Z"/>
    <path fill={shade} stroke="none" d="M25 119C28 132 39 143 55 145C75 161 122 152 142 147C157 142 166 133 173 123C175 137 169 145 161 149C154 164 129 168 110 164C85 174 56 166 45 156C28 155 21 143 24 130Z"/>
    <path fill={shade} stroke="none" d="M61 70Q71 63 86 67Q78 74 62 76ZM119 63Q130 59 140 67Q134 72 124 70Z"/>
    <path d="M34 108Q34 100 40 95M164 106Q166 112 161 119" fill="none" stroke={shade} strokeWidth="3.5"/>
    <g className="cast-beard" fill={accent}>
      <path d="M65 118C53 113 48 118 46 127C41 142 62 149 76 145C72 152 70 157 71 161C82 161 91 156 97 150C99 162 104 168 111 172C116 162 118 157 116 150C123 156 132 157 138 153C135 147 130 143 124 141C141 147 153 138 153 129C154 122 150 117 145 117C143 129 130 127 122 121C115 115 106 112 101 119C94 115 82 117 75 124C68 128 61 126 65 118Z"/>
      <path d="M78 139Q86 136 94 127M108 132Q107 143 103 151M127 137Q120 134 115 125" fill="none" stroke={ink} strokeWidth="2.6"/>
    </g>
    {face}
  </>;
}

function Fry({paint:{body,shade,accent,ink},face,pose}:Parts) {
  return <>
    <g className="cast-fry-foot-left"><path fill={shade} d="M79 152Q76 166 67 174L55 167Q44 171 51 182Q55 190 62 190L81 173L90 157Z"/></g>
    <g className="cast-fry-foot-right"><path fill={body} d="M87 152L93 170Q98 181 106 178L117 169Q123 183 129 178Q137 171 128 158Q123 152 117 156L102 166L98 151Z"/></g>
    <g transform={'rotate(' + (pose === 'surprised' ? 23 : pose === 'nervous' ? -27 : pose === 'happy' ? 10 : 0) + ' 87 83)'}>
      <g className="cast-fry-arm">
        <path d="M89 84Q62 69 58 51" fill="none" stroke={ink} strokeWidth="6"/>
        <path fill={body} d="M56 57C52 53 45 49 48 44C50 39 58 37 62 39C67 39 69 45 66 50L62 57Z"/>
      </g>
    </g>
    <path d="M104 93L135 103L127 121" fill="none" stroke={ink} strokeWidth="6"/>
    <path fill={body} d="M126 118Q135 118 134 126Q130 134 121 130Q116 127 121 121Z"/>
    <path fill={body} d="M86 15L112 7L128 17Q120 36 116 54C108 76 111 104 104 124L94 158Q84 164 67 157C75 141 80 123 83 106Q89 76 85 55Z"/>
    <path fill={shade} stroke="none" d="M113 11L124 18Q111 54 108 81L104 112L92 155L82 158Q94 127 99 98Q101 72 104 54Z"/>
    <path fill={accent} stroke="none" d="M133 44Q143 26 149 31Q153 36 133 44ZM137 52Q154 43 156 49Q157 54 137 52Z"/>
    {face}
  </>;
}

function Mash({paint:{body,shade,accent},face,pose}:Parts) {
  return <>
    <path fill={body} d="M18 147Q24 141 40 139C32 125 48 113 67 111C63 100 77 90 98 85C120 79 132 67 115 63C135 57 157 75 154 92C153 100 148 106 141 112C159 114 175 124 167 139C188 140 195 151 188 163C197 173 185 184 163 178C145 185 131 176 119 179C107 186 91 177 80 180Q67 184 58 178C39 180 32 173 23 178Q8 177 9 164Q7 155 18 147Z"/>
    <path fill={shade} stroke="none" d="M13 164Q19 170 32 166Q44 163 54 172Q61 158 75 163Q87 173 98 170Q117 158 129 169Q149 174 163 169Q174 164 188 170C186 178 179 181 163 176C144 183 132 174 119 177C105 183 92 177 79 178Q65 183 56 176Q39 179 32 171Q18 178 13 164Z"/>
    <path d={pose === 'surprised' ? 'M54 143Q53 131 68 128Q77 129 75 139M151 142Q154 130 138 128Q129 130 132 140'
      : pose === 'nervous' ? 'M57 147Q72 137 84 149Q87 156 77 156M150 145Q135 140 125 150Q125 157 135 155'
      : 'M51 138Q69 132 79 143Q84 155 70 156M153 136Q136 132 129 143Q125 152 137 153'} fill="none" strokeWidth="3.8"/>
    <path d="M113 91Q128 86 133 76" stroke={shade} strokeWidth="3.2" fill="none"/>
    <path d="M70 125L66 126M138 124L142 125" stroke={accent} strokeWidth="4"/>
    {face}
  </>;
}

function Pip({paint:{body,shade,accent},face,pose}:Parts) {
  return <>
    <g className="cast-pip-foot">
      <path fill={shade} d="M67 156Q70 171 56 174Q52 183 64 183Q77 181 79 174L79 157Z"/>
    </g>
    <path fill={body} d="M113 155L112 174Q112 183 125 182Q138 180 133 174L125 169L126 154Z"/>
    <path fill={accent} d="M99 91C99 85 102 78 109 72C111 67 122 68 127 72C124 81 115 89 103 91Z"/>
    <path fill={body} d="M47 124C49 112 56 100 67 96C79 85 109 84 130 98Q149 108 149 132C152 152 134 168 115 168C102 178 72 166 62 165Q42 155 47 124Z"/>
    <path fill={shade} stroke="none" d="M49 137C62 157 100 161 129 150Q141 144 147 137C145 155 132 166 114 166C96 175 77 163 64 163Q52 157 49 137Z"/>
    <path transform={pose === 'surprised' ? 'rotate(37 68 146)' : undefined} fill={body}
      d="M55 135C63 128 73 132 73 140Q74 146 65 151Q52 150 55 135Z"/>
    <path transform={pose === 'surprised' ? 'rotate(-41 142 147)' : pose === 'happy' ? 'translate(2 -4)' : undefined}
      fill={body} d="M139 136Q147 130 154 136Q159 147 146 153L137 148Z"/>
    <circle cx="63" cy="119" r="2.8" fill={shade} stroke="none"/>
    {face}
  </>;
}

function Yam({paint:{body,shade,accent,ink},face,pose}:Parts) {
  return <>
    <path d="M53 162Q40 171 43 181Q43 189 36 191M62 166Q64 174 54 177Q48 182 49 188M79 157Q76 167 83 173Q87 181 84 189" fill="none" strokeWidth="3.8"/>
    <path fill={body} d="M40 153C46 126 61 104 77 80C94 56 111 43 130 33C140 28 145 21 146 13Q153 5 164 12C171 17 173 27 165 29Q160 31 157 23C154 59 141 93 121 122C105 145 90 164 71 173C61 186 46 177 41 169Q38 162 40 153Z"/>
    <path fill={shade} stroke="none" d="M61 157C93 142 109 118 129 85C142 64 148 43 154 30C151 60 140 92 120 121C101 147 88 164 69 172C60 183 49 175 45 169Z"/>
    <path fill="none" stroke={shade} strokeWidth="4" d="M91 66Q96 65 99 60M53 146Q56 149 61 145M74 133Q79 137 85 134"/>
    <path fill={body} d="M51 122Q62 113 72 117L86 127L101 124Q109 128 104 135L82 139Q72 136 66 131L54 134Z"/>
    <g transform={pose === 'surprised' ? 'translate(2 -4) rotate(-11 105 106)' : pose === 'smug' ? 'rotate(9 105 106)' : undefined}>
      <g className="cast-yam-moustache" fill={accent}>
        <path d="M107 106C104 98 99 99 90 103Q83 107 76 103C79 117 96 119 107 110Z"/>
        <path d="M105 106C109 97 118 98 127 103Q132 106 138 102C137 114 124 120 107 111Z"/>
      </g>
    </g>
    <g className="cast-yam-hand"><path fill={body} d="M115 130L128 111Q129 105 136 107Q142 111 136 117L132 133Q124 139 115 136Z"/></g>
    <path className="cast-yam-sweat" fill={accent} stroke={ink} strokeWidth="3.4"
      d="M141 72C139 78 132 83 133 89C135 96 144 95 146 88Q147 83 141 72Z"/>
    {face}
  </>;
}

function Chip({paint:{body,shade,accent},face,pose}:Parts) {
  return <>
    <path fill={shade} d="M66 151L49 172Q41 167 30 174Q21 182 33 184L55 181L79 154Z"/>
    <path fill={body} d="M119 149L133 173Q145 172 153 180Q154 184 146 185L126 183L109 155Z"/>
    <path fill={body} d="M46 125L31 133L45 146Q52 148 50 155Q44 163 36 155L19 140Q15 133 21 128L42 111Z"/>
    <path transform={pose === 'surprised' ? 'rotate(-26 151 121)' : pose === 'nervous' ? 'rotate(25 151 121)' : undefined}
      fill={body} d="M144 119L164 98Q167 94 168 89Q171 84 175 88L175 94L185 92Q193 94 188 99L176 104L154 129Z"/>
    <path fill={body} d="M36 104Q25 99 32 89Q35 85 48 82Q46 71 55 68Q62 65 71 66Q72 56 81 56Q89 55 96 58Q103 46 114 49L123 52Q132 41 143 47Q153 37 163 46Q173 51 165 65Q158 72 151 86C147 100 161 108 155 122Q163 134 151 140Q152 150 139 151Q135 162 122 158Q115 169 104 161Q95 167 84 159Q72 164 65 153Q53 156 47 145Q35 143 40 132Q29 125 37 116Z"/>
    <path fill={shade} stroke="none" d="M37 96C54 94 91 112 153 124L153 130Q99 125 44 105ZM50 77Q71 79 151 102L153 109Q104 112 48 85ZM71 66Q93 66 156 80L152 89Q119 83 70 73ZM48 131Q82 138 142 146L139 151Q94 154 49 140Z"/>
    <path className="cast-chip-edge" d="M145 51Q157 44 166 54Q155 58 147 70" stroke={accent} strokeWidth="4.2" fill="none"/>
    <path fill={accent} stroke="none" d="M57 116Q64 115 66 117Q68 122 60 123Q56 122 57 116ZM130 118Q138 116 141 121Q142 126 132 125Q128 123 130 118Z"/>
    {face}
  </>;
}

const stems = [
  'M70 100C63 83 53 76 38 77',
  'M84 96C82 73 73 65 66 52',
  'M96 95C83 75 103 60 98 40',
  'M109 94C116 79 112 67 131 60',
  'M122 98C132 88 140 88 157 78',
];

function Old({paint:{body,shade,accent,ink},face,pose}:Parts) {
  return <>
    <g className="cast-old-sprigs" fill={accent}>
      {stems.map(stem => <path key={stem} d={stem} strokeWidth="9" fill="none"/>)}
      {stems.map(stem => <path key={stem} d={stem} stroke={accent} strokeWidth="4.6" fill="none"/>)}
      <path d="M47 80Q28 86 21 78Q24 62 48 73ZM68 59Q47 55 47 39Q62 35 70 54ZM74 62Q73 46 86 41Q94 56 74 62Z"/>
      <path d="M99 45Q78 35 83 20Q97 17 104 34Q102 15 118 11Q129 26 105 44Z"/>
      <path d="M129 64Q125 46 135 41Q148 47 138 60Q153 52 160 61Q153 72 129 64Z"/>
      <path d="M155 81Q157 68 173 68Q185 78 165 83Q180 83 179 96Q164 99 155 81Z"/>
    </g>
    <path fill={body} d="M29 153Q24 142 35 131Q31 123 42 120Q44 99 61 95Q69 87 86 89Q101 83 115 91Q139 90 146 104Q161 113 160 126Q172 136 170 147Q183 164 167 172Q150 181 124 174Q104 184 87 174Q65 182 44 173Q27 172 29 153Z"/>
    <path fill={shade} stroke="none" d="M30 155C47 161 74 160 91 164Q127 163 169 150Q177 162 165 171Q149 178 123 172Q102 181 88 172Q67 180 45 171Q29 171 30 155Z"/>
    <path d="M45 130Q52 125 59 127M39 141Q47 137 54 139M143 126Q150 128 154 135M146 141Q153 143 157 147M74 99Q88 94 100 97" stroke={shade} strokeWidth="3.4" fill="none"/>
    {face}
    <g className="cast-old-glasses" fill="none" stroke={ink} strokeWidth="3.5">
      <circle cx="83" cy="120" r="12"/><circle cx="114" cy="120" r="12"/>
      <path d="M95 120Q99 115 102 120M70 120L61 118M126 120L137 117"/>
    </g>
    <g className="cast-old-book" transform={pose === 'nervous' ? 'translate(1 -5) rotate(7 104 164)' : pose === 'smug' ? 'rotate(-7 105 159)' : undefined}>
      <path fill={shade} d="M61 145Q82 138 100 153Q112 142 139 142L131 173Q113 174 101 181Q85 172 66 173Z"/>
      <path className="cast-old-page" fill={accent} d="M63 145Q82 134 102 151Q118 137 138 141L137 149Q115 146 102 159Q81 144 65 151Z"/>
      <path d="M101 160V177" fill="none" strokeWidth="2.3"/>
    </g>
    <path fill={body} d="M67 150Q58 143 52 147Q46 152 53 158Q61 164 71 159Q74 155 67 150Z"/>
    <path fill={body} d="M136 149Q145 142 150 147Q156 153 147 160Q136 164 131 158Q131 152 136 149Z"/>
  </>;
}

const bodies = {god:God,fry:Fry,mash:Mash,pip:Pip,yam:Yam,chip:Chip,old:Old};

// Face anchors are measured on each drawing. The number is the half-gap between pupils.
const anchors:Record<CastId,readonly [x:number,y:number,gap:number,eye:number]> = {
  god:[101,98,16,4],fry:[98,72,7,2.8],mash:[105,121,17,4.2],pip:[106,120,19,8.1],
  yam:[111,89,12,3.9],chip:[102,104,15,4.9],old:[98.5,120,15.5,3.6],
};

const bodyPose:Record<CastId,readonly [happy:string,surprised:string,smug:string,nervous:string]> = {
  god:['translate(-4 9) scale(1.04 .95) rotate(-4 100 155)','translate(5 -12) scale(.95 1.06)','rotate(-7 100 153)','translate(-4 14) scale(1.04 .925) rotate(5 100 153)'],
  fry:['rotate(-10 93 158)','translate(4 -10) scale(.95 1.055) rotate(12 93 158)','rotate(-16 93 158)','translate(8 13) scale(.92 .93) rotate(6 93 158)'],
  mash:['translate(-9 17) scale(1.09 .91)','translate(15 -27) scale(.85 1.15)','rotate(-6 95 162)','translate(8 13) scale(.92 .93) rotate(4 95 162)'],
  pip:['rotate(-13 102 161)','translate(6 -13) scale(.94 1.07)','rotate(12 103 163)','translate(-5 13) scale(1.05 .925)'],
  yam:['rotate(-8 72 152)','translate(4 -4) scale(.95 1.03) rotate(11 72 152)','rotate(4 72 152)','translate(1 9) scale(1 .95) rotate(-10 72 152)'],
  chip:['rotate(-9 98 149)','translate(7 -9) scale(.93 1.05) rotate(8 98 149)','rotate(-10 98 149)','translate(-4 9) scale(1.04 .95) rotate(8 98 149)'],
  old:['rotate(-7 101 153)','translate(5 -9) scale(.95 1.05) rotate(4 101 153)','rotate(-8 101 153)','translate(-6 12) scale(1.06 .93) rotate(4 101 153)'],
};

const poseIndex = {happy:0,surprised:1,smug:2,nervous:3} as const;

function Face({id,pose,paint}: {id:CastId; pose:Expression; paint:Paint}) {
  const [x,y,gap,eye] = anchors[id];
  const serious = id === 'god';
  const scholarly = id === 'old';
  const wary = pose === 'nervous' || (pose === 'rest' && id === 'yam');
  const startled = pose === 'surprised';
  const proud = pose === 'smug' || (pose === 'rest' && id === 'chip');
  const grin = pose === 'happy';
  const browTop = -(eye + (startled ? 11 : 7));
  const browWidth = id === 'fry' ? 4 : id === 'pip' ? 8 : 7;
  const browTilt = wary ? 23 : proud || serious ? -19 : 0;
  const mouthY = serious ? 11 : scholarly ? 12 : id === 'yam' ? 28 : id === 'pip' ? 16 : 15;

  return <g transform={'translate(' + x + ' ' + y + ')'}>
    <g className="cast-brows" fill="none" strokeWidth={id === 'fry' ? 2.7 : 3.7}>
      {[-1,1].map(side => {
        const offset = side*gap;
        const top = browTop + (proud ? side*2.1 : 0);
        return <g key={side} transform={'translate(' + offset + ' ' + top + ') rotate(' + side*browTilt + ')'}>
          {serious ? <path fill={paint.accent} strokeWidth="3.15"
            d="M-11 2Q-9 -5 -4 -3Q-2 -7 3 -3Q9 -3 12 3Q2 9 -11 2Z"/>
            : <path d={'M' + -browWidth + ' 1 Q0 ' + (grin ? -6 : -4) + ' ' + browWidth + ' 0'}/>}
        </g>;
      })}
    </g>
    <g className="cast-gaze" fill={paint.ink} stroke="none">
      {[-1,1].map(side => {
        const dx = side * gap + (wary ? 2 : proud ? -1.7 : 0);
        const dy = (proud ? side*1.4 : 0) + (grin ? -1.4 : 0);
        const radius = eye * (startled ? 1.13 : wary ? .88 : 1);
        return <g key={side}>
          <ellipse data-pupil="" cx={dx} cy={dy} rx={radius} ry={radius * (id === 'pip' ? 1.28 : 1.11)}/>
          {id === 'pip' && <circle cx={dx+radius*.24} cy={dy-radius*.45} r={radius*.23} fill={paint.body}/>}
        </g>;
      })}
    </g>
    <g transform={'translate(0 ' + mouthY + ')'} fill="none" strokeWidth={id === 'fry' ? 2.6 : 3.4}>
      {startled ? <ellipse fill={paint.ink} stroke="none" cx="1" cy={serious ? -1 : 0}
        rx={id === 'fry' ? 4.5 : 5.4} ry={serious || scholarly ? 3.5 : 6.6}/>
        : wary ? <path d={id === 'yam' ? 'M-5 2Q0 -3 6 2' : 'M-7 2Q-2 -4 2 0T8 -1'}/>
        : grin ? <path d={serious ? 'M-8 -2Q0 3 8 -2' : 'M-8 -2Q0 8 9 -2'} />
        : proud ? <path d={serious ? 'M-8 0L1 0Q6 0 8 -3' : 'M-6 2Q2 5 9 -2'}/>
        : <path d={serious ? 'M-7 1L7 -1' : id === 'fry' ? 'M-5 1L5 -3' : 'M-6 0Q0 5 7 0'}/>}
    </g>
  </g>;
}

export function Character({id,pose='rest',silhouette=false,className}: {
  id:CastId; pose?:Expression; silhouette?:boolean; className?:string;
}) {
  const [body,shade,accent] = cast[id].palette;
  const ink = silhouette ? '#000' : outline;
  const paint = silhouette ? {ink,body:ink,shade:ink,accent:ink} : {ink,body,shade,accent};
  const Body = bodies[id];
  const form = pose === 'rest' ? undefined : bodyPose[id][poseIndex[pose]];
  return <svg className={className} viewBox={cast[id].viewBox} preserveAspectRatio="xMidYMax meet"
    aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg"
    stroke={ink} strokeWidth="4.6" strokeLinecap="round" strokeLinejoin="round" fill="none"
    data-cast-character={id} data-cast-expression={pose}>
    <g className="cast-reaction-layer">
      <g className="cast-idle-layer">
        <g transform={form}>
          <Body paint={paint} pose={pose} face={<Face id={id} pose={pose} paint={paint}/>}/>
        </g>
      </g>
    </g>
  </svg>;
}
