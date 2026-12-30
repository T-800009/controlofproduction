(function (root, factory) {
    if (typeof module === "object" && module.exports) module.exports = factory();
    else root.T800Core = factory();
}(this, function () {
    "use strict";
    var TABS = ["MB51", "7000", "7001", "2000", "1500", "COOIS", "KOB1", "ZPP009"];
    var SHEET_ID = "1E36Lf79omaeXrk2etiSdKJRVCtJbeYdYR5gnaOwAMQE";
    var ALIASES = {
        order: ["ordem","ordemdeproducao","op","order","productionorder","prono","aufnr"],
        material: ["material","materialsapno","sapno","sap","codigosap","partnumber","matnr"],
        quantity: ["quantidade","qtdtotalentrada","qtdtotal","qty","quantity","actualquantity","menge"],
        bom: ["bomqty","qtdbom","quantidadebom","qtybom","quantidadeprevista","requiredquantity"]
    };
    function trim(v) { return String(v === null || v === undefined ? "" : v).replace(/^\s+|\s+$/g, ""); }
    function normalize(v) {
        var s = trim(v).toLowerCase(), a = "áàâãäéèêëíìîïóòôõöúùûüçñ", b = "aaaaaeeeeiiiiooooouuuucn", i;
        for (i = 0; i < a.length; i++) s = s.split(a.charAt(i)).join(b.charAt(i));
        return s.replace(/[^a-z0-9]/g, "");
    }
    function inList(a, v) { for (var i = 0; i < a.length; i++) if (a[i] === v) return true; return false; }
    function isAlias(v, type) { return inList(ALIASES[type], normalize(v)); }
    function number(v) {
        if (typeof v === "number") {
            if (!isFinite(v)) throw new Error("Quantidade inválida.");
            return v;
        }
        var s = trim(v).replace(/\u00a0/g,"").replace(/\s/g,""), neg = false, p;
        if (!s) return 0;
        if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1,-1); }
        if (/-$/.test(s)) { neg = true; s = s.slice(0,-1); }
        if (s.charAt(0) === "-") { neg = true; s = s.slice(1); }
        if (s.charAt(0) === "+") s = s.slice(1);
        if (!/^\d[\d.,]*$/.test(s)) throw new Error("Quantidade não reconhecida: " + trim(v));
        if (s.indexOf(",") >= 0) {
            if (s.indexOf(".") >= 0 && s.lastIndexOf(".") > s.lastIndexOf(",")) s = s.replace(/,/g,"");
            else s = s.replace(/\./g,"").replace(",",".");
        } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g,"");
        p = Number(s);
        if (!isFinite(p)) throw new Error("Quantidade inválida: " + trim(v));
        return neg ? -p : p;
    }
    function sapQuantity(q, movement) {
        var n = number(q), m = trim(movement);
        if (m === "261") return -Math.abs(n);
        if (m === "262") return Math.abs(n);
        throw new Error("A MB51 trouxe movimento diferente de 261/262: " + m);
    }
    function order(v) {
        var s;
        if (typeof v === "number") {
            if (!isFinite(v) || Math.floor(v) !== v || Math.abs(v) > 9007199254740991) return "";
            s = v.toFixed(0);
        } else s = trim(v);
        if (/^\d+\.0+$/.test(s)) s = s.split(".")[0];
        if (!/^\d{7,20}$/.test(s)) return "";
        s = s.replace(/^0+(?=\d)/,"");
        return s.length >= 7 ? s : "";
    }
    function date(v) {
        var m = trim(v).match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
        if (!m) throw new Error("Use a data no formato DD.MM.AAAA.");
        var d = new Date(+m[3], +m[2]-1, +m[1]);
        if (d.getFullYear() !== +m[3] || d.getMonth() !== +m[2]-1 || d.getDate() !== +m[1]) throw new Error("Data inexistente: " + trim(v));
        return { value: d.getTime(), text: ("0"+m[1]).slice(-2)+"."+("0"+m[2]).slice(-2)+"."+m[3] };
    }
    function period(from, to) {
        var a = date(from), b = date(to);
        if (a.value > b.value) throw new Error("A data inicial precisa ser anterior ou igual à data final.");
        return { from: a.text, to: b.text };
    }
    function sapDate(value, format) {
        var parts = date(value).text.split("."), formats = {
            "YYYY.MM.DD": [2,1,0,"."], "DD.MM.YYYY": [0,1,2,"."],
            "MM/DD/YYYY": [1,0,2,"/"], "MM-DD-YYYY": [1,0,2,"-"],
            "YYYY/MM/DD": [2,1,0,"/"], "YYYY-MM-DD": [2,1,0,"-"]
        };
        if (!Object.prototype.hasOwnProperty.call(formats,format)) throw new Error("Confira o formato de data do SAP em Conexões.");
        var f = formats[format];
        return [parts[f[0]],parts[f[1]],parts[f[2]]].join(f[3]);
    }
    function endpoint(url) {
        url = trim(url);
        if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec(?:\?[^#\s]*)?$/.test(url)) {
            throw new Error("Cole a URL publicada do Apps Script que termina em /exec.");
        }
        return url;
    }
    function parseDelimited(text, separator) {
        text = String(text).replace(/^\uFEFF/,"");
        var rows = [], row = [], field = "", quoted = false, i, ch, next;
        for (i = 0; i < text.length; i++) {
            ch = text.charAt(i); next = text.charAt(i+1);
            if (ch === '"') {
                if (quoted && next === '"') { field += '"'; i++; }
                else if (quoted || field === "") quoted = !quoted;
                else field += ch;
            } else if (ch === separator && !quoted) { row.push(field); field = ""; }
            else if ((ch === "\n" || ch === "\r") && !quoted) {
                if (ch === "\r" && next === "\n") i++;
                row.push(field); rows.push(row); row = []; field = "";
            } else field += ch;
        }
        if (quoted) throw new Error("O arquivo contém aspas abertas. Exporte novamente como CSV/TSV.");
        if (field !== "" || row.length) { row.push(field); rows.push(row); }
        while (rows.length && blank(rows[rows.length-1])) rows.pop();
        return rows;
    }
    function blank(row) { for (var i = 0; i < row.length; i++) if (trim(row[i])) return false; return true; }
    function detectDelimited(text) {
        var candidates = ["\t",";",",","|"], best = null, bestScore = -1, rows, counts, i, j, n, score;
        for (i = 0; i < candidates.length; i++) {
            try { rows = parseDelimited(text, candidates[i]); } catch (e) { continue; }
            counts = {}; score = 0;
            for (j = 0; j < Math.min(rows.length,60); j++) {
                n = rows[j].length;
                if (n > 1) counts[n] = (counts[n] || 0) + 1;
                for (var k = 0; k < n; k++) if (isAlias(rows[j][k],"order") || isAlias(rows[j][k],"material")) score += 30;
            }
            for (var c in counts) if (Object.prototype.hasOwnProperty.call(counts,c)) score += counts[c] * Math.min(+c,60);
            if (score > bestScore) { bestScore = score; best = rows; }
        }
        if (!best || bestScore === 0) throw new Error("Não identifiquei uma tabela no arquivo. Use Excel, CSV ou TSV com cabeçalhos.");
        return best;
    }
    function findHeader(rows, source) {
        var limit = Math.min(60, rows.length), i, j, cols, ok;
        for (i = 0; i < limit; i++) {
            cols = {};
            for (j = 0; j < rows[i].length; j++) {
                for (var type in ALIASES) if (Object.prototype.hasOwnProperty.call(ALIASES,type) && isAlias(rows[i][j],type)) cols[type] = j;
            }
            ok = cols.order !== undefined;
            if (source === "KOB1") ok = ok && cols.material !== undefined && cols.quantity !== undefined;
            if (source === "ZPP009") ok = ok && cols.material !== undefined && cols.bom !== undefined;
            if (ok) return {index:i, columns:cols};
        }
        var required = source === "COOIS" ? "Ordem/OP" : source === "KOB1" ? "Ordem, Material e Quantidade" : "Ordem, Material e BOM Qty";
        throw new Error("Não encontrei os cabeçalhos de "+source+": "+required+". Confira o arquivo selecionado.");
    }
    function prepare(rows, source) {
        if (!inList(TABS,source)) throw new Error("Fonte não autorizada.");
        var h = findHeader(rows,source), data = rows.slice(h.index), width = data[0].length, i, j, op, seen = {}, orders = [], out = [];
        if (data.length < 2) throw new Error("O arquivo tem apenas cabeçalho. A planilha foi preservada.");
        if (data.length * width > 2000000) throw new Error("A tabela ultrapassa 2 milhões de células. Filtre o arquivo antes de importar.");
        for (i = 0; i < data.length; i++) {
            if (i > 0 && blank(data[i])) continue;
            var row = data[i].slice(0,width);
            for (j = row.length; j < width; j++) row.push("");
            if (i > 0 && h.columns.order !== undefined) {
                op = order(row[h.columns.order]);
                if (op) {
                    row[h.columns.order] = op;
                    if (!seen[op]) { seen[op] = true; orders.push(op); }
                }
            }
            if(i>0&&(source==="KOB1"||source==="ZPP009")){
                var qcol=source==="KOB1"?h.columns.quantity:h.columns.bom;
                if(op&&!trim(row[qcol]))throw new Error("Há uma OP sem quantidade na linha "+(h.index+i+1)+". Confira o arquivo.");
                if(trim(row[qcol])){
                    try{row[qcol]=number(row[qcol]);}catch(quantityError){if(op)throw quantityError;}
                }
                if(h.columns.material!==undefined)row[h.columns.material]=trim(row[h.columns.material]);
            }
            out.push(row);
        }
        if (out.length < 2) throw new Error("Não há dados abaixo do cabeçalho.");
        if (source === "COOIS" && !orders.length) throw new Error("Nenhuma OP válida foi encontrada na COOIS.");
        if (source === "COOIS" && orders.length > 5000) throw new Error("A COOIS tem mais de 5.000 OPs. Filtre a lista antes de importar.");
        return {rows:out, orders:orders, rowCount:out.length-1, columnCount:width};
    }
    function validateGrid(rows, source) {
        if (!inList(TABS,source)) throw new Error("Aba não autorizada.");
        if (!rows || rows.length < 2 || !rows[0] || !rows[0].length) throw new Error("A consulta não retornou dados. A planilha anterior foi preservada.");
        var width = rows[0].length, matrix = [], i, j, any = false;
        if (rows.length * width > 2000000) throw new Error("A tabela ultrapassa 2 milhões de células.");
        for (i = 0; i < rows.length; i++) {
            if (rows[i].length > width) throw new Error("O relatório contém colunas desalinhadas.");
            var row = rows[i].slice(0);
            for (j = row.length; j < width; j++) row.push("");
            if (i && !blank(row)) any = true;
            matrix.push(row);
        }
        if (!any) throw new Error("A consulta trouxe apenas linhas vazias. A planilha anterior foi preservada.");
        return matrix;
    }
    function mb51(rows, allowedOrders, plant) {
        var head = rows[0], m = {}, i, row, result = [];
        for (i = 0; i < head.length; i++) m[normalize(head[i])] = i;
        var oi=m.ordem, mi=m.material, qi=m.quantidade, bi=m.tipodemovimento;
        if (oi===undefined || mi===undefined || qi===undefined || bi===undefined) throw new Error("A variante MB51 não trouxe Ordem, Material, Quantidade e Tipo de movimento.");
        var allowed = {}, pi=m.centro, ui=m.umbasica;
        if(allowedOrders){for(i=0;i<allowedOrders.length;i++)allowed[allowedOrders[i]]=true;}
        if(plant&&pi===undefined)throw new Error("A MB51 precisa trazer Centro.");
        result.push(["NEW COD"].concat(head));
        for (i=1; i<rows.length; i++) {
            row=rows[i].slice(0);
            var op=order(row[oi]), mat=trim(row[mi]);
            if(!op || !mat) throw new Error("A MB51 trouxe uma linha sem Ordem ou Material. Nenhum dado foi enviado.");
            if(allowedOrders&&!allowed[op])throw new Error("A MB51 trouxe a OP "+op+", que não está entre as OPs pedidas pelo BOM × OP. Confira a seleção múltipla no SAP.");
            if(plant&&(trim(row[pi]).toUpperCase()!==plant||ui!==undefined&&!trim(row[ui])))throw new Error("A MB51 trouxe Centro ou Unidade incompatível. Confira a variante.");
            if(!trim(row[qi]))throw new Error("A MB51 trouxe Quantidade em branco. Nenhum dado foi enviado.");
            row[oi]=op; row[mi]=mat; row[qi]=sapQuantity(row[qi],row[bi]);
            result.push([mat+op].concat(row));
        }
        return validateGrid(result,"MB51");
    }
    function mb51Export(rows,allowedOrders,plant,decimalChoice){
        var aliases={order:ALIASES.order,material:ALIASES.material,
            qty:["quantidade","quantity","menge","qtd","qtdumb","qtdumbasica","quantidadeumb","quantidadeemumbasica","quantidadeumbasica"],
            movement:["tipodemovimento","tipodemov","tipomovimento","tipomov","movementtype","bwart","tmv","tm"],
            plant:["centro","cen","plant","werks"],unit:["umbasica","umbas","umb","unidadebasica","unidmedidabasica","unidadedemedidabasica","baseunitofmeasure","baseunit","meins"],
            depot:["deposito","dep","storagelocation","lgort"],newcod:["newcod"],
            amount:["montanteemml","montanteemmi","montanteemmoedalocal","amountinlc","amountinlocalcurrency","dmbtr"]};
        var names={order:"Ordem",material:"Material",qty:"Quantidade",movement:"Tipo de movimento",plant:"Centro",unit:"UM básica",depot:"Depósito"};
        // A UM básica fica de fora: há layout sem ela, e a unidade da BOM do site é a que vale.
        var required=["order","material","qty","movement","plant","depot"],map=null,head=-1,r,c,k,m,s,complete,duplicate,near=null,found,lack;
        if(!rows||!rows.length)throw new Error("A exportação da MB51 está vazia.");
        for(r=0;r<Math.min(60,rows.length);r++){
            m={};duplicate=false;
            for(c=0;c<rows[r].length;c++){
                s=normalize(rows[r][c]);
                for(k in aliases)if(Object.prototype.hasOwnProperty.call(aliases,k)&&inList(aliases[k],s)){if(m[k]!==undefined)duplicate=true;m[k]=c;}
            }
            complete=true;found=0;lack=[];for(c=0;c<required.length;c++){if(m[required[c]]===undefined){complete=false;lack.push(names[required[c]]);}else found++;}
            if(!near||found>near.found)near={found:found,lack:lack};
            if(complete){if(duplicate)throw new Error("A exportação da MB51 contém cabeçalhos repetidos. Confira a variante.");map=m;head=r;break;}
        }
        if(!map)throw new Error(near.found?"O layout da MB51 no SAP não tem a coluna "+near.lack.join(", ")+". Inclua no layout ou escolha outro em Configuração do SAP, na janela do robô.":"A exportação da MB51 veio sem o cabeçalho das colunas. Tente de novo.");
        var width=rows[head].length,clean=[],row,isHeader,totalMarker,headers=rows[head].slice(0),kept=[];
        if(rows.length*width>2000000)throw new Error("A exportação da MB51 ultrapassa 2 milhões de células. Refine o período.");
        for(k in names)if(Object.prototype.hasOwnProperty.call(names,k)&&map[k]!==undefined)headers[map[k]]=names[k];
        for(c=0;c<width;c++)if(c!==map.newcod)kept.push(c);
        for(r=head+1;r<rows.length;r++){
            row=rows[r];if(blank(row)||/^[\s=+|\-]+$/.test(row.join("")))continue;
            isHeader=true;for(c=0;c<required.length;c++){k=required[c];if(normalize(row[map[k]])!==normalize(rows[head][map[k]]))isHeader=false;}
            if(isHeader)continue;
            totalMarker=/^(?:\*{1,3}|total|total geral|subtotal)$/i;
            if(!order(row[map.order])&&!trim(row[map.movement])&&(totalMarker.test(trim(row[map.order]))||totalMarker.test(trim(row[map.material]))||(!trim(row[map.material])&&totalMarker.test(trim(row[0])))))continue;
            for(c=width;c<row.length;c++)if(trim(row[c]))throw new Error("A MB51 contém colunas desalinhadas na linha "+(r+1)+".");
            clean.push(row.slice(0,width));
        }
        decimalChoice=decimalChoice||"auto";
        if(!inList(["auto",",","."],decimalChoice))throw new Error("Confira o formato dos números da MB51 em Conexões.");
        var decimal=stockDecimal(clean,-1,{qty:map.qty,value:map.amount}),out=[],picked;
        if(decimalChoice!=="auto"){
            if(decimal&&decimal!==decimalChoice)throw new Error("Os separadores do arquivo MB51 não correspondem ao formato salvo em Conexões.");
            decimal=decimalChoice;
        }
        picked=[];for(c=0;c<kept.length;c++)picked.push(headers[kept[c]]);out.push(picked);
        for(r=0;r<clean.length;r++){
            row=clean[r];
            if(!trim(row[map.qty]))throw new Error("A MB51 trouxe Quantidade em branco. Nenhum dado foi enviado.");
            row[map.qty]=stockNumber(row[map.qty],decimal,"MB51");
            picked=[];for(c=0;c<kept.length;c++)picked.push(row[kept[c]]===undefined?"":row[kept[c]]);out.push(picked);
        }
        return mb51(out,allowedOrders,plant);
    }
    // Arquivo que o usuario exportou: fica so com o que o site pediu. Nunca completa coluna que falta.
    function fileRows(rows,source,orders,plant){
        var head=-1,m={},r,c,s,keep,allowed={},out,move;
        for(r=0;r<Math.min(60,rows.length)&&head<0;r++){
            m={};
            for(c=0;c<rows[r].length;c++){
                s=normalize(rows[r][c]);
                if(m.order===undefined&&inList(ALIASES.order,s))m.order=c;
                if(m.plant===undefined&&inList(["centro","cen","plant","werks"],s))m.plant=c;
                if(m.depot===undefined&&inList(["deposito","dep","storagelocation","lgort"],s))m.depot=c;
                if(m.move===undefined&&inList(["tipodemovimento","tipodemov","tipomovimento","tipomov","movementtype","bwart","tmv","tm"],s))m.move=c;
            }
            if(m.plant!==undefined&&m.depot!==undefined&&(source!=="MB51"||m.order!==undefined&&m.move!==undefined))head=r;
        }
        if(head<0)throw new Error(source==="MB51"?"O arquivo da MB51 precisa trazer Ordem, Tipo de movimento, Centro e Depósito.":"O arquivo da MB52 precisa trazer Centro e Depósito.");
        out=[rows[head]];for(r=0;orders&&r<orders.length;r++)allowed[orders[r]]=true;
        for(r=head+1;r<rows.length;r++){
            if(trim(rows[r][m.plant]).toUpperCase()!==plant)continue;
            if(source==="MB51"){move=trim(rows[r][m.move]).replace(/\.0+$/,"");keep=(move==="261"||move==="262")&&!!allowed[order(rows[r][m.order])];}
            else keep=trim(rows[r][m.depot]).replace(/\.0+$/,"")===source;
            if(keep)out.push(rows[r]);
        }
        if(out.length<2)throw new Error(source==="MB51"?"O arquivo da MB51 não tem consumo de nenhuma OP do BOM x OP.":"O arquivo da MB52 não tem linhas do depósito "+source+" em "+plant+".");
        return out;
    }
    function missingOrders(rows,orders){
        var column=-1,seen={},out=[],i;
        for(i=0;i<rows[0].length&&column<0;i++)if(isAlias(rows[0][i],"order"))column=i;
        for(i=1;i<rows.length;i++)seen[order(rows[i][column])]=true;
        for(i=0;i<orders.length;i++)if(!seen[orders[i]])out.push(orders[i]);
        return out;
    }
    function stocks(rows,depot,plant){
        rows=validateGrid(rows,depot);
        var m={},i,h=rows[0];
        for(i=0;i<h.length;i++)m[normalize(h[i])]=i;
        var qi=m.utilizacaolivre,vi=m.valutilizlivre,mi=m.material,ui=m.umbasica,di=m.deposito,pi=m.centro;
        if(qi===undefined||mi===undefined||ui===undefined||di===undefined||pi===undefined)throw new Error("A MB52 precisa trazer Material, Centro, Depósito, UM básica e Utilização livre.");
        for(i=1;i<rows.length;i++){
            if(trim(rows[i][di])!==depot||trim(rows[i][pi]).toUpperCase()!==plant)throw new Error("A MB52 trouxe centro ou depósito diferente de "+plant+"/"+depot+". Confira os filtros no SAP.");
            if(!trim(rows[i][mi])||!trim(rows[i][ui])||!trim(rows[i][qi]))throw new Error("A MB52 trouxe Material, Unidade ou Quantidade em branco. Nenhum dado foi enviado.");
            rows[i][qi]=number(rows[i][qi]);
            if(vi!==undefined&&trim(rows[i][vi]))rows[i][vi]=number(rows[i][vi]);
        }
        return rows;
    }
    // Locate the exported table by its headers, never by column position.
    function stockExport(rows,depot,plant,decimalFormat){
        if(!inList(["7000","7001","2000","1500"],depot))throw new Error("Depósito não autorizado.");
        var aliases={material:["material","matnr","codigomaterial","codigosap"],description:["textobrevematerial","textobrevemat","descricaodomaterial","descricao","materialdescription","maktx"],
            plant:["centro","cen","plant","werks"],depot:["deposito","dep","storagelocation","lgort"],unit:["umbasica","umb","unidadebasica","unidmedidabasica","unidadedemedidabasica","baseunitofmeasure","baseunit","meins"],
            qty:["utilizacaolivre","livreutilizacao","unrestricted","unrestricteduse","unrestrictedusestock","labst"],value:["valutilizlivre","valorutilizacaolivre","valueunrestricted","valueunrestricteduse","salk3"],location:["localizacao","storagebin","lgpla"]};
        var map=null,head=-1,r,c,k,m,s,row,out=[],hasData,duplicate,decimal,qty,value,isHeader;
        if(!rows||!rows.length)throw new Error("A exportação da MB52 está vazia.");
        for(r=0;r<Math.min(60,rows.length);r++){
            m={};duplicate=false;for(c=0;c<rows[r].length;c++){s=normalize(rows[r][c]);for(k in aliases)if(Object.prototype.hasOwnProperty.call(aliases,k)&&inList(aliases[k],s)){if(m[k]!==undefined)duplicate=true;m[k]=c;}}
            if(m.material!==undefined&&m.plant!==undefined&&m.depot!==undefined&&m.unit!==undefined&&m.qty!==undefined){if(duplicate)throw new Error("A exportação contém cabeçalhos repetidos.");map=m;head=r;break;}
        }
        if(!map)throw new Error("A planilha exportada precisa trazer Material, Centro, Depósito, UM básica e Utilização livre. Confira a variante da MB52.");
        decimal=(decimalFormat===","||decimalFormat===".")?decimalFormat:stockDecimal(rows,head,map);
        out.push(["Material","Texto breve material","Centro","Depósito","UM básica","Utilização livre","Val.utiliz.livre"]);
        if(map.location!==undefined)out[0].push("Localização");
        for(r=head+1;r<rows.length;r++){
            row=rows[r];hasData=false;for(c=0;c<row.length;c++)if(trim(row[c])){hasData=true;break;}
            if(!hasData)continue;
            if(/^[\s=+|\-]+$/.test(row.join("")))continue;
            isHeader=true;for(k in map)if(Object.prototype.hasOwnProperty.call(map,k)&&normalize(row[map[k]])!==normalize(rows[head][map[k]]))isHeader=false;
            if(isHeader)continue;
            // Only explicit total records may be removed. A blank material is an error.
            s=normalize(row[map.material]);
            if((s==="total"||s==="totalgeral"||s==="subtotal")&&!trim(row[map.plant])&&!trim(row[map.depot]))continue;
            if(!s&&!trim(row[map.plant])&&!trim(row[map.depot])&&map.description!==undefined&&/^(total|totalgeral|subtotal)$/.test(normalize(row[map.description])))continue;
            qty=trim(row[map.qty])?stockNumber(row[map.qty],decimal):"";
            value=map.value===undefined||!trim(row[map.value])?"":stockNumber(row[map.value],decimal);
            out.push([trim(row[map.material]),map.description===undefined?"":row[map.description],trim(row[map.plant]),trim(row[map.depot]),trim(row[map.unit]),qty,value]);
            if(map.location!==undefined)out[out.length-1].push(row[map.location]===undefined?"":row[map.location]);
        }
        return stocks(out,depot,plant);
    }
    function stockDecimal(rows,head,map){
        var decimal="",r,c,cols=[map.qty,map.value],s,hint;
        for(r=head+1;r<rows.length;r++)for(c=0;c<cols.length;c++){
            if(cols[c]===undefined||typeof rows[r][cols[c]]==="number")continue;
            s=trim(rows[r][cols[c]]).replace(/[\s()\-+]/g,"");hint="";
            if(!/^[0-9.,]+$/.test(s))continue;
            if(s.indexOf(",")>=0&&s.indexOf(".")>=0)hint=s.lastIndexOf(",")>s.lastIndexOf(".")?",":".";
            else if(/^[0-9]+[.,][0-9]{1,2}$/.test(s))hint=s.indexOf(",")>=0?",":".";
            else if(/^[0-9]{1,3}(,[0-9]{3}){2,}$/.test(s))hint=".";
            else if(/^[0-9]{1,3}(\.[0-9]{3}){2,}$/.test(s))hint=",";
            if(hint&&decimal&&hint!==decimal)throw new Error("A exportação mistura formatos numéricos diferentes. Confira os separadores de milhar e decimal no relatório.");
            if(hint)decimal=hint;
        }
        return decimal;
    }
    function stockNumber(v,decimal,source){
        source=source||"MB52";
        if(typeof v==="number")return number(v);
        var s=trim(v).replace(/\s/g,""),negative=false;
        if(/^\(.*\)$/.test(s)){negative=true;s=s.slice(1,-1);}
        if(/-$/.test(s)){negative=true;s=s.slice(0,-1);}
        if(s.charAt(0)==="-"){negative=true;s=s.slice(1);}
        else if(s.charAt(0)==="+")s=s.slice(1);
        if(!decimal&&/[.,]/.test(s))throw new Error("Não foi possível determinar o formato numérico de "+trim(v)+". "+(source==="MB51"?"Confira Números da MB51 em Conexões, ou inclua Montante em moeda local na variante.":"Inclua a coluna Val.utiliz.livre na exportação da MB52."));
        var valid=decimal==="."?/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/:decimal===","?/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/:/^\d+$/;
        if(!valid.test(s))throw new Error("Valor incompatível com o formato numérico da "+source+": "+trim(v));
        s=decimal==="."?s.replace(/,/g,""):s.replace(/\./g,"").replace(",",".");
        var n=Number(s);if(!isFinite(n))throw new Error("Valor numérico inválido na "+source+".");
        return negative?-n:n;
    }
    function sapText(text){
        text=String(text).replace(/^\uFEFF/,"");
        if(text.length>20*1024*1024)throw new Error("A exportação excede 20 MB. Refine o relatório no SAP.");
        if(text.indexOf("\t")<0||/[\x00\uFFFD]/.test(text))throw new Error("O arquivo não está em texto tabulado válido. Confira o formato de exportação local do SAP.");
        var lines=text.split(/\r\n|\n|\r/),rows=[],i;
        for(i=0;i<lines.length;i++)rows.push(lines[i].split("\t"));
        return rows;
    }
    function stockCsv(rows){
        var lines=["sep=;"],row,r,c,v;
        for(r=0;r<rows.length;r++){
            row=[];for(c=0;c<rows[r].length;c++){
                v=rows[r][c];
                if(typeof v==="number")v=String(v).replace(".",",");
                else{v=String(v===undefined||v===null?"":v);if(/^[\s]*[=+@\-]/.test(v))v="'"+v;}
                row.push('"'+v.replace(/"/g,'""')+'"');
            }lines.push(row.join(";"));
        }return lines.join("\r\n")+"\r\n";
    }
    return {TABS:TABS,SHEET_ID:SHEET_ID,trim:trim,normalize:normalize,number:number,sapQuantity:sapQuantity,order:order,
        date:date,period:period,sapDate:sapDate,endpoint:endpoint,parseDelimited:parseDelimited,
        detectDelimited:detectDelimited,prepare:prepare,validateGrid:validateGrid,mb51:mb51,mb51Export:mb51Export,stocks:stocks,stockExport:stockExport,fileRows:fileRows,missingOrders:missingOrders,sapText:sapText,stockCsv:stockCsv};
}));
